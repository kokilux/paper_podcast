import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, requestScript, requestSpeech } from '@/lib/api-client';
import { encodeWav, makeSilence, parseWav } from '@/lib/audio';

afterEach(() => {
  vi.unstubAllGlobals();
});

function wavB64(seconds = 0.2): string {
  const wav = encodeWav(makeSilence(seconds, 24000, 1), 24000, 1, 16);
  return Buffer.from(wav).toString('base64');
}

describe('requestScript', () => {
  it('returns the script and model', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ script: { title: 't', turns: [] }, model: 'm' }), { status: 200 }),
      ),
    );
    const result = await requestScript({
      text: 'x',
      meta: { title: 't' },
      provider: 'gemini',
      apiKey: 'k',
      model: 'm',
      style: 'solo',
      length: 'short',
    });
    expect(result.model).toBe('m');
  });

  it('throws ApiClientError with the server message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'APIキーが拒否されました', code: 'auth_error' }), { status: 401 }),
      ),
    );
    await expect(
      requestScript({
        text: 'x',
        meta: { title: 't' },
        provider: 'gemini',
        apiKey: 'k',
        model: 'm',
        style: 'solo',
        length: 'short',
      }),
    ).rejects.toMatchObject({ status: 401, code: 'auth_error', message: 'APIキーが拒否されました' });
  });
});

describe('requestSpeech', () => {
  it('merges server-merged batch WAVs and reports progress', async () => {
    const calls: { url: string; body: any }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(
          JSON.stringify({ merged: true, mime: 'audio/wav', audioBase64: wavB64(0.2) }),
          { status: 200 },
        );
      }),
    );

    const progress: [number, number][] = [];
    const result = await requestSpeech({
      turns: [
        { speaker: 'host', text: 'あ'.repeat(3000) }, // 2 chunks（1800文字で分割）
        { speaker: 'expert', text: 'い' },
      ],
      provider: 'gemini',
      apiKey: 'k',
      model: 'gemini-3.8-flash-tts',
      voiceHost: 'Kore',
      voiceExpert: 'Puck',
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(result.mime).toBe('audio/wav');
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const info = parseWav(bytes);
    expect(info).not.toBeNull();
    // 1バッチに3セグメントがまとまる → マージ後の WAV は1クリップ分（0.2s）
    expect(info!.durationSec).toBeCloseTo(0.2, 2);
    expect(progress.at(-1)).toEqual([3, 3]);
    expect(calls[0].body.segments[0].voice).toBe('Kore');
    expect(calls[0].body.segments.at(-1).voice).toBe('Puck');
  });

  it('merges non-merged WAV clips on the client', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        new Response(
          JSON.stringify({
            merged: false,
            clips: [
              { speaker: 'host', text: 'a', audioBase64: wavB64(0.1), mime: 'audio/wav' },
              { speaker: 'expert', text: 'b', audioBase64: wavB64(0.1), mime: 'audio/wav' },
            ],
          }),
          { status: 200 },
        ),
      ),
    );

    const result = await requestSpeech({
      turns: [
        { speaker: 'host', text: 'a' },
        { speaker: 'expert', text: 'b' },
      ],
      provider: 'openai',
      apiKey: 'k',
      model: 'gpt-4o-mini-tts',
      voiceHost: 'nova',
      voiceExpert: 'onyx',
    });
    const info = parseWav(new Uint8Array(await result.blob.arrayBuffer()));
    expect(info!.durationSec).toBeGreaterThan(0.5);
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
