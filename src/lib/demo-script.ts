import type { PodcastScript, PaperMeta, ScriptLength, ScriptStyle, ScriptTurn } from './types';

/**
 * APIキーが無いときや LLM が失敗したときに使う、ルールベースの簡易台本生成。
 * 論文本文の見出し・文を抜き出して「概要 → 背景 → 手法 → 結果 → まとめ」の
 * ポッドキャスト風台本に組み立てる。内容の正確な要約ではない旨を必ず含める。
 */

interface Section {
  heading: string;
  body: string;
}

const SECTION_PATTERNS: { key: string; re: RegExp }[] = [
  { key: 'abstract', re: /^(abstract|summary|概要|要旨)$/i },
  { key: 'intro', re: /^(?:\d+\.?\s*)?(introduction|はじめに|序論)$/i },
  { key: 'background', re: /^(?:\d+\.?\s*)?(background|related work|先行研究|関連研究)$/i },
  { key: 'method', re: /^(?:\d+\.?\s*)?(method|methods|methodology|approach|model|手法|方法|提案手法|モデル)$/i },
  { key: 'results', re: /^(?:\d+\.?\s*)?(experiments?|results|evaluation|実験|結果|評価)$/i },
  { key: 'conclusion', re: /^(?:\d+\.?\s*)?(conclusions?|discussion|まとめ|結論|考察)$/i },
];

function splitSections(text: string): Section[] {
  const lines = text.split('\n');
  const sections: Section[] = [];
  let current: Section = { heading: '', body: '' };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      current.body += '\n';
      continue;
    }
    const isHeadingLike =
      line.length <= 80 &&
      (SECTION_PATTERNS.some((p) => p.re.test(line)) ||
        /^\d+(?:\.\d+)*\s+[A-Z][^.!?]{2,60}$/.test(line) ||
        /^[0-9]+[.．、]\s*.{2,30}$/.test(line));

    if (isHeadingLike) {
      if (current.heading || current.body.trim()) sections.push(current);
      current = { heading: line, body: '' };
    } else {
      current.body += line + ' ';
    }
  }
  if (current.heading || current.body.trim()) sections.push(current);
  return sections;
}

function matchSection(sections: Section[], key: string): Section | undefined {
  const pattern = SECTION_PATTERNS.find((p) => p.key === key);
  if (pattern) {
    const exact = sections.find((s) => pattern.re.test(s.heading.trim()));
    if (exact) return exact;
  }
  if (key === 'method') {
    return sections.find((s) => /^\d+(?:\.\d+)*\s+.{2,60}$/.test(s.heading.trim()));
  }
  return undefined;
}

/** 英文・和文の文単位に分割する。 */
export function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  // 日本語の句点・感嘆符・疑問符、またはピリオド+空白/終端で文を区切る
  const parts: string[] = [];
  let buffer = '';
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    buffer += ch;
    const isJaEnd = ch === '。' || ch === '！' || ch === '？';
    const isAsciiEnd =
      (ch === '.' || ch === '!' || ch === '?') &&
      (i === clean.length - 1 || /\s/.test(clean[i + 1] ?? ''));
    if (isJaEnd || isAsciiEnd) {
      if (buffer.trim()) parts.push(buffer.trim());
      buffer = '';
    }
  }
  if (buffer.trim()) parts.push(buffer.trim());
  return parts;
}

function pickSentences(text: string, maxSentences: number, maxChars: number): string[] {
  const sentences = splitSentences(text)
    .filter((s) => s.length >= 20 && !/^(figure|table|参考文献|references)/i.test(s))
    .sort((a, b) => scoreSentence(b) - scoreSentence(a));

  const picked: string[] = [];
  let total = 0;
  for (const s of sentences) {
    if (picked.length >= maxSentences) break;
    if (total + s.length > maxChars && picked.length > 0) continue;
    picked.push(s);
    total += s.length;
  }
  return picked;
}

function scoreSentence(s: string): number {
  let score = 0;
  if (/propose|present|introduce|suggest|提案|導入|提示/.test(s)) score += 3;
  if (/result|achiev|outperform|improv|結果|向上|改善|達成/.test(s)) score += 2;
  if (/attention|transformer|method|model|手法|モデル|機構/.test(s)) score += 2;
  if (/conclu|future|まとめ|結論|今後/.test(s)) score += 1;
  // 数値入りの文は結果として有望
  if (/\d+(?:\.\d+)?/.test(s)) score += 1;
  return score;
}

function shorten(text: string, max = 150): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

export function generateDemoScript(
  paperText: string,
  meta: PaperMeta,
  options: { style: ScriptStyle; length: ScriptLength },
): PodcastScript {
  const sections = splitSections(paperText);

  const abstract = matchSection(sections, 'abstract');
  const intro = matchSection(sections, 'intro');
  const background = matchSection(sections, 'background');
  const method = matchSection(sections, 'method');
  const results = matchSection(sections, 'results');
  const conclusion = matchSection(sections, 'conclusion');

  const overviewSource = abstract?.body || intro?.body || paperText;
  const overview = pickSentences(overviewSource, 2, 320);
  const backgroundSentences = pickSentences(background?.body || intro?.body || '', 1, 180);
  const methodSentences = pickSentences(method?.body || '', 2, 280);
  const resultSentences = pickSentences(results?.body || '', 2, 260);
  const conclusionSentences = pickSentences(conclusion?.body || '', 1, 180);

  const title = meta.title || 'この論文';
  const authors = meta.authors?.length ? meta.authors.slice(0, 3).join('、') : '';
  const depth = options.length === 'short' ? 0 : options.length === 'standard' ? 1 : 2;

  const summary = [
    overview[0] ? shorten(overview[0], 120) : `${title} の概要`,
    methodSentences[0] ? shorten(methodSentences[0], 120) : '提案手法の要点',
    resultSentences[0] ? shorten(resultSentences[0], 120) : '主な結果',
  ];
  const highlights = [
    methodSentences[0] ? shorten(methodSentences[0], 120) : '提案内容の確認',
    resultSentences[0] ? shorten(resultSentences[0], 120) : '結果の確認',
  ];
  const keywords = extractKeywords(paperText);

  const turns: ScriptTurn[] = [];

  if (options.style === 'conversation') {
    turns.push({
      speaker: 'host',
      text: `こんにちは。今日の論文ポッドキャストでは、「${title}」をやさしく解説していきます。${
        authors ? `著者は ${authors} らです。` : ''
      }`,
    });
    turns.push({
      speaker: 'expert',
      text: 'よろしくお願いします。まずはこの論文が何を解決しようとしているのか、ざっくり見ていきましょう。',
    });
    turns.push({
      speaker: 'host',
      text: overview.length
        ? `論文の出だしには、こう書かれています。${overview.map((s) => translateHint(s)).join(' ')}`
        : `この論文は「${title}」というテーマに取り組んでいます。`,
    });
    if (depth >= 1 && backgroundSentences.length) {
      turns.push({
        speaker: 'expert',
        text: `背景を少し整理します。${backgroundSentences.map((s) => translateHint(s)).join(' ')}`,
      });
    }
    if (methodSentences.length) {
      turns.push({
        speaker: 'host',
        text: `では、提案されている手法を見てみましょう。${methodSentences.map((s) => translateHint(s)).join(' ')}`,
      });
    }
    if (depth >= 1) {
      turns.push({
        speaker: 'expert',
        text: 'ポイントは、従来のやり方と比べて「何を変えたのか」です。この論文では、その違いを明確に示そうとしています。',
      });
    }
    if (resultSentences.length) {
      turns.push({
        speaker: 'host',
        text: `結果についてです。${resultSentences.map((s) => translateHint(s)).join(' ')}`,
      });
    }
    if (depth >= 2 && conclusionSentences.length) {
      turns.push({
        speaker: 'expert',
        text: `最後に、まとめの部分です。${conclusionSentences.map((s) => translateHint(s)).join(' ')}`,
      });
    }
    turns.push({
      speaker: 'expert',
      text: '以上がこの論文の大まかな内容です。厳密な評価や実験の詳細は、ぜひ原論文もあわせて確認してみてください。',
    });
    turns.push({
      speaker: 'host',
      text: '今日もお聞きいただきありがとうございました。また次の論文でお会いしましょう。',
    });
  } else {
    turns.push({
      speaker: 'host',
      text: `「${title}」を解説します。${authors ? `著者は ${authors} らです。` : ''}`,
    });
    turns.push({
      speaker: 'host',
      text: overview.length
        ? `まず概要です。${overview.map((s) => translateHint(s)).join(' ')}`
        : `この論文は「${title}」というテーマを扱っています。`,
    });
    if (depth >= 1 && backgroundSentences.length) {
      turns.push({ speaker: 'host', text: `背景です。${backgroundSentences.map((s) => translateHint(s)).join(' ')}` });
    }
    if (methodSentences.length) {
      turns.push({ speaker: 'host', text: `提案手法です。${methodSentences.map((s) => translateHint(s)).join(' ')}` });
    }
    if (resultSentences.length) {
      turns.push({ speaker: 'host', text: `結果です。${resultSentences.map((s) => translateHint(s)).join(' ')}` });
    }
    if (depth >= 2 && conclusionSentences.length) {
      turns.push({ speaker: 'host', text: `まとめです。${conclusionSentences.map((s) => translateHint(s)).join(' ')}` });
    }
    turns.push({
      speaker: 'host',
      text: '以上でこの論文の解説を終わります。詳細は原論文をご確認ください。',
    });
  }

  return { title, summary, highlights, keywords, turns };
}

/**
 * 簡易モードでは英文をそのまま読み上げるため、日本語の読み上げが不自然になるのを避けるため
 * 先頭に「原文では」といった補助を付ける。翻訳はできないので原文引用であることを明示する。
 */
function translateHint(sentence: string): string {
  const clean = sentence.replace(/\s+/g, ' ').trim();
  const isMostlyAscii = (clean.match(/[A-Za-z]/g)?.length ?? 0) > clean.length * 0.5;
  if (isMostlyAscii) {
    return `原文では、${shorten(clean, 220)} と述べています。`;
  }
  return clean;
}

function extractKeywords(text: string): string[] {
  const stop = new Set([
    'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were', 'have', 'has', 'not', 'but', 'which',
    'our', 'their', 'they', 'can', 'will', 'been', 'more', 'than', 'also', 'such', 'into', 'over', 'these', 'those',
    'using', 'used', 'use', 'based', 'between', 'each', 'both', 'when', 'where', 'while', 'about', 'other', 'most',
    'model', 'models', 'results', 'result', 'paper', 'section', 'figure', 'table', 'show', 'shows', 'shown',
  ]);
  const freq = new Map<string, number>();
  for (const word of text.toLowerCase().match(/[a-z][a-z\-]{3,}/g) ?? []) {
    if (stop.has(word)) continue;
    freq.set(word, (freq.get(word) ?? 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([word]) => word);
}
