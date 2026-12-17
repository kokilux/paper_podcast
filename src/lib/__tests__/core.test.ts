import { describe, expect, it } from 'vitest';
import { estimateDurationSec, formatDuration, guessTitle, normalizePaperText, splitForSpeech } from '@/lib/text';
import {
  base64ToBytes,
  bytesToBase64,
  concatWavClips,
  encodeWav,
  guessAudioMime,
  isWav,
  makeSilence,
  parseWav,
  wavDurationSec,
} from '@/lib/audio';
import { extractJsonObject, truncatePaperText } from '@/lib/shared/prompts';
import { normalizeScript } from '@/lib/shared/schema';
import { generateDemoScript, splitSentences } from '@/lib/demo-script';

describe('text utilities', () => {
  it('joins hyphenated line breaks and collapses blank lines', () => {
    const raw = 'The architec-\nture is simple.\n\n\n\nPage 12\n12\nNext line.';
    const normalized = normalizePaperText(raw);
    expect(normalized).toContain('The architecture is simple.');
    expect(normalized).not.toContain('\n\n\n');
    expect(normalized.split('\n')).not.toContain('12');
  });

  it('strips references when requested and keeps content otherwise', () => {
    const body = 'Introduction text. '.repeat(30) + '\n\nReferences\n[1] Someone. 2017.';
    expect(normalizePaperText(body, { stripReferences: true })).not.toContain('[1] Someone');
    expect(normalizePaperText(body)).toContain('[1] Someone');
  });

  it('guesses titles from the first meaningful line or file name', () => {
    expect(guessTitle('Attention Is All You Need\nAbstract')).toBe('Attention Is All You Need');
    expect(guessTitle('arxiv 1706.03762\nsomething', 'my-paper_v2.pdf')).toBe('my paper v2');
  });

  it('splits long text on sentence boundaries without exceeding the limit', () => {
    const text = 'これはテストです。'.repeat(100);
    const chunks = splitForSpeech(text, 50);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(50);
    expect(chunks.join('')).toBe(text);
  });

  it('estimates and formats durations', () => {
    expect(estimateDurationSec('あ'.repeat(360))).toBe(60);
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(0)).toBe('0:00');
  });
});

describe('audio utilities', () => {
  it('encodes and parses WAV headers', () => {
    const pcm = makeSilence(1.5, 24000, 1);
    const wav = encodeWav(pcm, 24000, 1, 16);
    expect(isWav(wav)).toBe(true);
    const info = parseWav(wav);
    expect(info).not.toBeNull();
    expect(info!.sampleRate).toBe(24000);
    expect(info!.channels).toBe(1);
    expect(info!.durationSec).toBeCloseTo(1.5, 2);
    expect(wavDurationSec(wav)).toBeCloseTo(1.5, 2);
    expect(guessAudioMime(wav)).toBe('audio/wav');
  });

  it('concatenates WAV clips with gaps and resamples mismatched rates', () => {
    const clipA = encodeWav(makeSilence(0.5, 24000, 1), 24000, 1, 16);
    const clipB = encodeWav(makeSilence(0.5, 48000, 1), 48000, 1, 16);
    const merged = concatWavClips([clipA, clipB], 0.25);
    const info = parseWav(merged);
    expect(info).not.toBeNull();
    expect(info!.sampleRate).toBe(24000);
    // 0.5 + 0.25 + 0.5 = 1.25s
    expect(info!.durationSec).toBeGreaterThan(1.2);
    expect(info!.durationSec).toBeLessThan(1.3);
  });

  it('round-trips base64', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 128]);
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual([0, 1, 2, 250, 255, 128]);
  });

  it('returns null for non-WAV input', () => {
    expect(parseWav(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(guessAudioMime(new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBe('audio/mpeg');
  });
});

describe('prompt helpers', () => {
  it('extracts JSON from fenced and noisy responses', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('Here you go:\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJsonObject('prefix {"a": {"b": "}"}} suffix')).toEqual({ a: { b: '}' } });
    expect(() => extractJsonObject('not json at all')).toThrow();
  });

  it('truncates very long papers while keeping head, middle, and tail', () => {
    const long = 'A'.repeat(1000) + 'B'.repeat(1000) + 'C'.repeat(1000);
    const out = truncatePaperText(long, 900);
    expect(out.length).toBeLessThan(1100);
    expect(out.startsWith('A')).toBe(true);
    expect(out).toContain('中略');
  });
});

describe('script normalization', () => {
  it('normalizes speakers, cleans markdown, and drops empty turns', () => {
    const script = normalizeScript(
      {
        title: ' テスト回 ',
        summary: '要点1、要点2',
        keywords: ['A', 'B'],
        turns: [
          { speaker: 'Host', text: '**こんにちは** 今日は [論文](https://example.com) を解説します。' },
          { role: 'guest', content: 'よろしくお願いします。' },
          { speaker: 'host', text: '   ' },
        ],
      },
      'fallback',
    );
    expect(script.title).toBe('テスト回');
    expect(script.summary).toEqual(['要点1', '要点2']);
    expect(script.turns).toHaveLength(2);
    expect(script.turns[0].text).toBe('こんにちは 今日は 論文 を解説します。');
    expect(script.turns[1].speaker).toBe('expert');
  });

  it('throws on unusable scripts', () => {
    expect(() => normalizeScript({ turns: [] }, 'x')).toThrow();
    expect(() => normalizeScript('nope', 'x')).toThrow();
  });
});

describe('demo script generator', () => {
  const sample = `Attention Is All You Need
Abstract
We propose the Transformer, a new architecture based solely on attention mechanisms. It improves translation quality.
1 Introduction
Recurrent networks are sequential and slow to train.
2 Method
The encoder has six identical layers and multi-head self-attention. Decoder adds cross attention.
3 Results
Our model achieves 28.4 BLEU on English to German translation, improving over previous best results.
4 Conclusion
We presented the first sequence transduction model based entirely on attention.`;

  it('produces conversation and solo scripts', () => {
    const conversation = generateDemoScript(sample, { title: 'Attention Is All You Need' }, {
      style: 'conversation',
      length: 'standard',
    });
    expect(conversation.turns[0].speaker).toBe('host');
    expect(conversation.turns.some((t) => t.speaker === 'expert')).toBe(true);
    expect(conversation.turns.length).toBeGreaterThanOrEqual(5);
    expect(conversation.summary.length).toBe(3);

    const solo = generateDemoScript(sample, { title: 'Test' }, { style: 'solo', length: 'short' });
    expect(solo.turns.every((t) => t.speaker === 'host')).toBe(true);
  });

  it('splits sentences for English and Japanese', () => {
    expect(splitSentences('Hello world. Second sentence! 日本語です。次の文です。')).toHaveLength(4);
  });
});
