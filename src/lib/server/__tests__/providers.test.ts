import { afterEach, describe, expect, it, vi } from 'vitest';
import { callChatCompletion, resolveChatBaseUrl, ProviderError } from '@/lib/server/llm';
import { resolveTtsBaseUrl, synthesizeSpeech } from '@/lib/server/tts';
import { encodeWav, makeSilence, parseWav } from '@/lib/audio';

const baseInput = {
  provider: 'gemini' as const,
  apiKey: 'test-key',
  model: 'gemini-4-hydrogen',
  text: 'paper text '.repeat(40),
  meta: { title: 'A Paper' },
  style: 'conversation' as const,
  length: 'short' as const,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolve base urls', () => {
  it('uses provider defaults and custom overrides', () => {
    expect(resolveChatBaseUrl('gemini')).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
    expect(resolveChatBaseUrl('openai')).toBe('https://api.openai.com/v1');
    expect(resolveChatBaseUrl('openai', 'https://gw.example.com/v1/')).toBe('https://gw.example.com/v1');
    expect(() => resolveChatBaseUrl('custom')).toThrow(ProviderError);
    expect(resolveTtsBaseUrl('gemini')).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(resolveTtsBaseUrl('openai', 'https://x/v1/')).toBe('https://x/v1');
  });
});

describe('callChatCompletion', () => {
  it('sends a chat completion request and returns content + usage', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          model: 'gemini-4-hydrogen',
          choices: [{ message: { content: '{"turns":[]}' } }],
          usage: { prompt_tokens: 10, completion_tokens: 20 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await callChatCompletion(baseInput);
    expect(result.content).toBe('{"turns":[]}');
    expect(result.model).toBe('gemini-4-hydrogen');
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 20 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('gemini-4-hydrogen');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[1].content).toContain('A Paper');
  });

  it('maps auth and rate limit errors cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'invalid key' } }), { status: 401 }),
      ),
    );
    await expect(callChatCompletion(baseInput)).rejects.toMatchObject({ status: 401, code: 'auth_error' });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":{"message":"slow down"}}', { status: 429 })),
    );
    await expect(callChatCompletion(baseInput)).rejects.toMatchObject({ status: 429, code: 'rate_limited' });
  });

  it('reports empty responses and network failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [] }), { status: 200 })),
    );
    await expect(callChatCompletion(baseInput)).rejects.toMatchObject({ code: 'empty_response' });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(callChatCompletion(baseInput)).rejects.toMatchObject({ code: 'network_error' });
  });
});

describe('synthesizeSpeech', () => {
  it('decodes Gemini inline audio (WAV base64)', async () => {
    const wav = encodeWav(makeSilence(0.25, 24000, 1), 24000, 1, 16);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'audio/wav', data: Buffer.from(wav).toString('base64') } }],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await synthesizeSpeech({
      provider: 'gemini',
      apiKey: 'k',
      model: 'gemini-3.8-flash-tts',
      segments: [{ speaker: 'host', text: 'こんにちは', voice: 'Kore' }],
      instructions: '落ち着いて',
    });

    expect(result.clips).toHaveLength(1);
    expect(result.clips[0].mime).toBe('audio/wav');
    expect(parseWav(result.clips[0].bytes)?.durationSec).toBeCloseTo(0.25, 2);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent');
    expect(init.headers['x-goog-api-key']).toBe('k');
    const body = JSON.parse(init.body);
    expect(body.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Kore');
    expect(body.contents[0].parts[0].speech_metadata).toEqual({ style: '落ち着いて' });
  });

  it('posts to OpenAI speech endpoint with wav format', async () => {
    const wav = encodeWav(makeSilence(0.1, 24000, 1), 24000, 1, 16);
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(wav.slice().buffer as ArrayBuffer, { status: 200, headers: { 'Content-Type': 'audio/wav' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await synthesizeSpeech({
      provider: 'openai',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini-tts',
      segments: [
        { speaker: 'host', text: 'A', voice: 'nova' },
        { speaker: 'expert', text: 'B', voice: 'onyx' },
      ],
      instructions: 'calm',
    });

    expect(result.clips.map((c) => c.text)).toEqual(['A', 'B']);
    expect(result.clips.map((c) => c.voice)).toEqual(['nova', 'onyx']);
    expect(result.clips.every((c) => c.mime === 'audio/wav')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/audio/speech');
    expect(init.headers.Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: 'gpt-4o-mini-tts', voice: 'nova', response_format: 'wav', instructions: 'calm' });
  });

  it('surfaces provider TTS errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'bad model' } }), { status: 404 })),
    );
    await expect(
      synthesizeSpeech({
        provider: 'gemini',
        apiKey: 'k',
        model: 'nope',
        segments: [{ speaker: 'host', text: 'x', voice: 'Kore' }],
      }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('errors when Gemini returns no audio', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [] }), { status: 200 })),
    );
    await expect(
      synthesizeSpeech({
        provider: 'gemini',
        apiKey: 'k',
        model: 'm',
        segments: [{ speaker: 'host', text: 'x', voice: 'Kore' }],
      }),
    ).rejects.toMatchObject({ code: 'empty_audio' });
  });
});
