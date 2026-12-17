/**
 * テキスト整形ユーティリティ。
 * サーバー・クライアント・テストのすべてから利用するため純粋関数のみ。
 */

/**
 * 論文PDFから抽出した生テキストを、
 * LLM に渡しやすいように正規化する。
 *
 * - 改行・タブ・連続空白の整理
 * - ハイフネーションされた英単語の結合
 * - 参考文献セクション以降の切り詰め（任意）
 * - ページ番号らしき行の除去
 */
export function normalizePaperText(raw: string, options: { stripReferences?: boolean } = {}): string {
  let text = raw.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/\u000c/g, '\n');

  // 行末のハイフネーション（例: "architec-\nture" → "architecture"）
  text = text.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2');

  // 行の前後空白を除去
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n');

  // 3行以上続く空行を2行に圧縮
  text = text.replace(/\n{3,}/g, '\n\n');

  // ページ番号だけの行を削除（例: "12", "- 3 -", "3 / 12"）
  text = text
    .split('\n')
    .filter((line) => !/^(?:[-–—]\s*)?\d{1,3}(?:\s*[/／]\s*\d{1,3})?(?:\s*[-–—])?$/.test(line.trim()))
    .join('\n');

  // 節見出しを保ちつつ空行を整える
  text = text.replace(/\n{3,}/g, '\n\n').trim();

  if (options.stripReferences) {
    const cut = findReferencesIndex(text);
    if (cut > 0) {
      text = text.slice(0, cut).trim();
    }
  }

  return text;
}

const REFERENCES_HEADING = /^(?:\d+\.?\s*)?(?:references|bibliography|参考文献|引用文献)$/i;

/** 参考文献セクションの開始位置を探す。見つからなければ -1。 */
export function findReferencesIndex(text: string): number {
  const lines = text.split('\n');
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    // 見出し行は短く、References などの語のみ
    if (line.length <= 60 && REFERENCES_HEADING.test(line)) {
      // 文書の前半すぎる場合は目次や概要中の言及の可能性があるので無視
      if (offset > text.length * 0.35) {
        return offset;
      }
    }
    offset += lines[i].length + 1;
  }
  return -1;
}

/** 論文の先頭からタイトルらしき行を推定する。 */
export function guessTitle(text: string, fileName?: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 8 && l.length <= 180);

  const first = lines[0];
  if (first) {
    // タイトルらしくない行（arXiv ID、ライセンス、ページヘッダなど）を避ける
    const looksLikeNoise = /^(arxiv|preprint|doi|http|www\.|©|copyright|published|accepted|under review)/i.test(
      first,
    );
    if (!looksLikeNoise) {
      return cleanTitle(first);
    }
  }

  if (fileName) {
    return cleanTitle(
      fileName
        .replace(/\.pdf$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim(),
    );
  }

  return 'Untitled Paper';
}

function cleanTitle(title: string): string {
  return title.replace(/\s+/g, ' ').replace(/^["'“”]+|["'“”]+$/g, '').trim().slice(0, 200) || 'Untitled Paper';
}

/**
 * 台本の音声合成用にテキストを整形する。
 * Markdown 記号を除去し、読み上げ時に不自然な記号を取り除く。
 */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'URL')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * テキストを最大文字数で文単位に分割する（長い台本を音声APIの制限内に収める）。
 */
export function splitForSpeech(text: string, maxChars: number): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  // 日本語・英語の文末で分割
  const sentences = normalized.match(/[^。！？!?.\n]+[。！？!?.]?/g) ?? [normalized];
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    const s = sentence.trim();
    if (!s) continue;
    if ((current + s).length <= maxChars) {
      current += s;
    } else {
      if (current) chunks.push(current.trim());
      current = s;
    }
  }
  if (current.trim()) chunks.push(current.trim());

  // 1文が maxChars を超える極端なケースは強制分割
  const result: string[] = [];
  for (const chunk of chunks) {
    if (chunk.length <= maxChars) {
      result.push(chunk);
    } else {
      for (let i = 0; i < chunk.length; i += maxChars) {
        result.push(chunk.slice(i, i + maxChars));
      }
    }
  }
  return result;
}

/** 文字数から日本語の読み上げ時間（秒）をざっくり推定する。 */
export function estimateDurationSec(text: string): number {
  const chars = text.replace(/\s+/g, '').length;
  return Math.max(1, Math.round(chars / 6)); // 約360文字/分 = 6文字/秒
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return `${m}:${String(rest).padStart(2, '0')}`;
}
