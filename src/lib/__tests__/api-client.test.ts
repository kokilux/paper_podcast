import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, requestScript, requestSpeech } from '@/lib/api-client';
import { encodeWav, makeSilence, parseWav } from '@/lib/audio';

afterEach(() => {
  vi.unstubAllGlobals();
});

function wavBytes(seconds = 0.2): Uint8Array {
  return encodeWav(makeSilence(seconds, 24000, 1), 24000, 1, 16);
}

function wavB64(seconds = 0.2): string {
  return Buffer.from(wavBytes(seconds)).toString('base64');
}

interface Call {
  url: string;
  headers: Record<string, string>;
  body: any;
}

function recordCall(url: string, init?: RequestInit): Call {
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  let body: any = null;
  try {
    body = init?.body ? JSON.parse(String(init.body)) : null;
  } catch {
    body = init?.body;
  }
  return { url, headers, body };
}

const SCRIPT_JSON = JSON.stringify({
  title: 'Transformer 入門',
  summary: '要約',
  keyPoints: ['要点1'],
  turns: [
    { speaker: 'host', text: 'こんにちは' },
    { speaker: 'expert', text: 'よろしくお願いします' },
  ],
});

function chatCompletionResponse(content = SCRIPT_JSON) {
  return new Response(
    JSON.stringify({
      model: 'gemini-4-hydrogen',
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 100, completion_tokens: 50 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function geminiAudioResponse() {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ inlineData: { mimeType: 'audio/wav', data: wavB64(0.2) } }],
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

const baseScriptParams = {
  text: 'x'.repeat(300),
  meta: { title: 'Transformer 入門' },
  provider: 'gemini' as const,
  apiKey: 'test-key-123',
  model: 'gemini-4-hydrogen',
  style: 'solo' as const,
  length: 'short' as const,
};

describe('requestScript (browser-direct)', () => {
  it('calls Gemini directly with x-goog-api-key and normalizes the script', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        return chatCompletionResponse();
      }),
    );

    const result = await requestScript(baseScriptParams);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(calls[0].headers['x-goog-api-key']).toBeUndefined(); // OpenAI互換エンドポイントは Bearer
    expect(calls[0].headers.authorization).toBe('Bearer test-key-123');
    expect(calls[0].url).not.toContain('test-key-123');
    expect(calls[0].body.response_format).toEqual({ type: 'json_object' });
    expect(calls[0].body.stream).toBe(true);
    // Gemini 4 の thinking 既定 high を low に抑える
    expect(calls[0].body.reasoning_effort).toBe('low');
    expect(calls[0].body.max_tokens).toBeGreaterThan(1000);
    expect(result.script.turns).toHaveLength(2);
    expect(result.script.turns[0].speaker).toBe('host');
    expect(result.model).toBe('gemini-4-hydrogen');
  });

  it('calls OpenAI directly for the openai provider', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        return chatCompletionResponse();
      }),
    );

    await requestScript({ ...baseScriptParams, provider: 'openai', model: 'gpt-6.1-terra' });
    expect(calls[0].url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[0].headers.authorization).toBe('Bearer test-key-123');
  });

  it('throws ApiClientError with the provider message for HTTP errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), {
          status: 401,
        }),
      ),
    );
    await expect(requestScript(baseScriptParams)).rejects.toMatchObject({
      status: 401,
      code: 'auth_error',
    });
  });

  it('falls back to /api/script when the direct call fails with a network/CORS error', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        if (String(url).startsWith('/api/')) {
          return new Response(
            JSON.stringify({ script: { title: 't', summary: '', keyPoints: [], turns: [] }, model: 'server-model' }),
            { status: 200 },
          );
        }
        throw new TypeError('Failed to fetch');
      }),
    );

    const result = await requestScript(baseScriptParams);
    expect(result.model).toBe('server-model');
    expect(calls.map((c) => c.url)).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      '/api/script',
    ]);
    // フォールバック時もキーはサーバーへ渡るが、URLには出ない
    expect(calls[1].body.apiKey).toBe('test-key-123');
  });

  it('reports the direct network error when both direct and server paths are unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(requestScript(baseScriptParams)).rejects.toBeInstanceOf(ApiClientError);
  });
});

describe('requestSpeech (browser-direct)', () => {
  it('calls Gemini TTS directly and merges WAV clips with gap silence', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        return geminiAudioResponse();
      }),
    );

    const progress: [number, number][] = [];
    const result = await requestSpeech({
      turns: [
        { speaker: 'host', text: 'こんにちは' },
        { speaker: 'expert', text: 'よろしくお願いします' },
      ],
      provider: 'gemini',
      apiKey: 'test-key-123',
      model: 'gemini-3.8-flash-tts',
      voiceHost: 'Kore',
      voiceExpert: 'Puck',
      instructions: '落ち着いた解説',
      onProgress: (done, total) => progress.push([done, total]),
    });

    // 無料枠のリクエスト数節約のため、会話全体を1回のリクエストで合成する
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent',
    );
    expect(calls[0].headers['x-goog-api-key']).toBe('test-key-123');
    expect(calls[0].url).not.toContain('key=');
    expect(calls[0].body.generationConfig.responseModalities).toEqual(['AUDIO']);
    // 話者が混在するのでマルチスピーカー設定（2人固定）
    const multi = calls[0].body.generationConfig.speechConfig.multiSpeakerVoiceConfig.speakerVoiceConfigs;
    expect(multi.map((m: any) => m.speaker)).toEqual(['Host', 'Expert']);
    expect(multi.map((m: any) => m.voiceConfig.prebuiltVoiceConfig.voiceName)).toEqual(['Kore', 'Puck']);
    // 発話ごとに speaker が指定される
    const parts = calls[0].body.contents[0].parts;
    expect(parts).toHaveLength(2);
    expect(parts[0].speech_metadata).toMatchObject({ speaker: 'Host', style: '落ち着いた解説' });
    expect(parts[1].speech_metadata).toMatchObject({ speaker: 'Expert' });
    expect(parts[0].text).toBe('こんにちは');

    expect(result.mime).toBe('audio/wav');
    const info = parseWav(new Uint8Array(await result.blob.arrayBuffer()));
    expect(info).not.toBeNull();
    expect(info!.durationSec).toBeCloseTo(0.2, 2);
    expect(progress.at(-1)).toEqual([1, 1]);
  });

  it('calls OpenAI /audio/speech directly and wraps raw PCM as WAV', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        // WAV ヘッダなしの PCM を返すケース
        const pcm = makeSilence(0.2, 24000, 1);
        return new Response(pcm.slice().buffer, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
      }),
    );

    const result = await requestSpeech({
      turns: [{ speaker: 'host', text: 'こんにちは' }],
      provider: 'openai',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini-tts',
      voiceHost: 'nova',
      voiceExpert: 'onyx',
    });

    expect(calls[0].url).toBe('https://api.openai.com/v1/audio/speech');
    expect(calls[0].headers.authorization).toBe('Bearer sk-test');
    expect(calls[0].body.voice).toBe('nova');
    expect(calls[0].body.response_format).toBe('wav');
    const info = parseWav(new Uint8Array(await result.blob.arrayBuffer()));
    expect(info).not.toBeNull();
    expect(info!.durationSec).toBeCloseTo(0.2, 2);
  });

  it('falls back to /api/speech when the direct call fails with CORS/network error', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        if (String(url).startsWith('/api/')) {
          return new Response(JSON.stringify({ merged: true, mime: 'audio/wav', audioBase64: wavB64(0.2) }), {
            status: 200,
          });
        }
        throw new TypeError('Failed to fetch');
      }),
    );

    const result = await requestSpeech({
      turns: [{ speaker: 'host', text: 'こんにちは' }],
      provider: 'gemini',
      apiKey: 'k',
      model: 'gemini-3.8-flash-tts',
      voiceHost: 'Kore',
      voiceExpert: 'Puck',
    });

    expect(calls.map((c) => c.url)).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent',
      '/api/speech',
    ]);
    const info = parseWav(new Uint8Array(await result.blob.arrayBuffer()));
    expect(info!.durationSec).toBeCloseTo(0.2, 2);
  });

  it('rejects empty scripts', async () => {
    await expect(
      requestSpeech({
        turns: [{ speaker: 'host', text: '   ' }],
        provider: 'gemini',
        apiKey: 'k',
        model: 'm',
        voiceHost: 'Kore',
        voiceExpert: 'Puck',
      }),
    ).rejects.toBeInstanceOf(ApiClientError);
  });
});

describe('requestScript streaming & resilience', () => {
  function sseResponse(chunks: string[]) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        for (const piece of chunks) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`));
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }

  it('requests stream:true and reports cumulative chars via onDelta', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        // JSON を3分割してストリーミング
        const parts = [SCRIPT_JSON.slice(0, 40), SCRIPT_JSON.slice(40, 90), SCRIPT_JSON.slice(90)];
        return sseResponse(parts);
      }),
    );

    const deltas: number[] = [];
    const result = await requestScript(baseScriptParams, undefined, { onDelta: (n) => deltas.push(n) });

    expect(calls[0].body.stream).toBe(true);
    expect(deltas.length).toBeGreaterThanOrEqual(3);
    expect(deltas.at(-1)).toBe(SCRIPT_JSON.length);
    expect(result.script.turns.length).toBe(2);
    expect(deltas.every((n, i) => i === 0 || n > deltas[i - 1])).toBe(true);
  });

  it('rejects with a timeout ApiClientError when the provider never responds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        // 何も返さないまま待ち続ける（idle timeout で abort されるまで）
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      }),
    );

    const started = Date.now();
    await expect(
      requestScript(baseScriptParams, undefined, { idleTimeoutMs: 120 }),
    ).rejects.toMatchObject({ status: 504, code: 'timeout' });
    // すぐに打ち切られていること（無限待ちしない）
    expect(Date.now() - started).toBeLessThan(3000);
  }, 10_000);

  it('propagates user abort without converting it to a timeout error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      }),
    );
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    await expect(
      requestScript(baseScriptParams, controller.signal, { idleTimeoutMs: 5000 }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('maps a 400 response_format error to one non-stream retry', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        if (calls.length === 1) {
          return new Response(JSON.stringify({ error: { message: 'response_format is not supported' } }), { status: 400 });
        }
        return chatCompletionResponse();
      }),
    );

    const result = await requestScript(baseScriptParams);
    expect(calls).toHaveLength(2);
    expect(calls[1].body.response_format).toBeUndefined();
    expect(calls[1].body.stream).toBeUndefined();
    expect(result.script.turns).toHaveLength(2);
  });
});

describe('requestScript retries & fallback', () => {
  it('retries with a shortened prompt then a fallback Gemini model after timeouts', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }),
    );

    const notices: string[] = [];
    await expect(
      requestScript({ ...baseScriptParams, text: 'あ'.repeat(12000) }, undefined, {
        idleTimeoutMs: 40,
        onNotice: (m) => notices.push(m),
      }),
    ).rejects.toMatchObject({ code: 'timeout' });

    expect(calls).toHaveLength(3);
    // 1回目: 元のモデル・元のテキスト長
    expect(calls[0].body.model).toBe('gemini-4-hydrogen');
    // 2回目: 同じモデル・短縮テキスト
    expect(calls[1].body.model).toBe('gemini-4-hydrogen');
    // 2回目はユーザー文（論文抜粋）が短縮されている
    const userLen = (call: Call) => String(call.body.messages[1].content).length;
    expect(userLen(calls[1])).toBeLessThan(userLen(calls[0]));
    // 3回目: フォールバックモデル
    expect(calls[2].body.model).toBe('gemini-3.5-flash-lite');
    expect(notices.some((m) => m.includes('短く'))).toBe(true);
    expect(notices.some((m) => m.includes('gemini-3.5-flash-lite'))).toBe(true);
  }, 10_000);

  it('falls back to the secondary model when the primary returns 503', async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(recordCall(url, init));
        if (calls.length === 1) {
          return new Response(JSON.stringify({ error: { message: 'The model is overloaded. Please try again later.' } }), {
            status: 503,
          });
        }
        return chatCompletionResponse();
      }),
    );

    const result = await requestScript(baseScriptParams);
    expect(result.model).toBe('gemini-4-hydrogen');
    // 1回目 503 → 2回目（短縮テキスト）で成功
    expect(calls).toHaveLength(2);
    expect(calls[1].body.model).toBe('gemini-4-hydrogen');
  });

  it('does not retry auth errors or retry on non-gemini providers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'invalid key' } }), { status: 401 })),
    );
    await expect(requestScript(baseScriptParams)).rejects.toMatchObject({ code: 'auth_error' });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 503 })));
    await expect(requestScript({ ...baseScriptParams, provider: 'openai' })).rejects.toBeInstanceOf(ApiClientError);
  });
});
