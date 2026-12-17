import { z } from 'zod';
import type { PodcastScript, ScriptTurn } from '../types';
import { cleanForSpeech } from '../text';

const rawScriptSchema = z.object({
  title: z.string().optional(),
  summary: z.union([z.array(z.string()), z.string()]).optional(),
  highlights: z.union([z.array(z.string()), z.string()]).optional(),
  keywords: z.union([z.array(z.string()), z.string()]).optional(),
  turns: z.array(
    z.object({
      speaker: z.string().optional(),
      text: z.string().optional(),
      // 一部のモデルは role / content で返すことがある
      role: z.string().optional(),
      content: z.string().optional(),
    }),
  ),
});

function toStringArray(value: string[] | string | undefined, max: number): string[] {
  if (!value) return [];
  const arr = Array.isArray(value) ? value : value.split(/[、,，\n]/);
  return arr
    .map((s) => s.replace(/^[\s\-・•*]+/, '').trim())
    .filter(Boolean)
    .slice(0, max);
}

function normalizeSpeaker(value: string | undefined): 'host' | 'expert' {
  const v = (value ?? '').toLowerCase();
  if (['expert', 'guest', 'speaker2', 'speaker_b', 'b', '専門家', '先生', '解説'].some((k) => v.includes(k))) {
    return 'expert';
  }
  return 'host';
}

/**
 * LLM が返した JSON を、画面・音声合成で安全に扱える PodcastScript に正規化する。
 * 足りない項目は空配列で補い、読み上げ文は発話として不自然な記号を落とす。
 */
export function normalizeScript(raw: unknown, fallbackTitle: string): PodcastScript {
  const parsed = rawScriptSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('AIが返した台本の形式が不正です。');
  }
  const data = parsed.data;

  const turns: ScriptTurn[] = [];
  for (const turn of data.turns) {
    const rawText = turn.text ?? turn.content ?? '';
    const text = cleanForSpeech(rawText).slice(0, 1200);
    if (text.length < 2) continue;
    turns.push({ speaker: normalizeSpeaker(turn.speaker ?? turn.role), text });
  }

  if (turns.length === 0) {
    throw new Error('AIが返した台本に読み上げ可能な発話がありませんでした。');
  }

  const title = (data.title ?? '').trim().slice(0, 120) || fallbackTitle;
  return {
    title,
    summary: toStringArray(data.summary, 5),
    highlights: toStringArray(data.highlights, 4),
    keywords: toStringArray(data.keywords, 8),
    turns: turns.slice(0, 80),
  };
}
