import { LENGTH_TARGET_CHARS, LENGTH_TARGET_MINUTES } from '../defaults';
import type { PaperMeta, ScriptLength, ScriptStyle } from '../types';

export interface PromptInput {
  text: string;
  meta: PaperMeta;
  style: ScriptStyle;
  length: ScriptLength;
}

/** 長すぎる論文は先頭・中盤・末尾を残して切り詰める。 */
export function truncatePaperText(text: string, maxChars = 42000): string {
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.6);
  const tail = Math.floor(maxChars * 0.25);
  const middleStart = Math.floor(text.length / 2 - maxChars * 0.075);
  return [
    text.slice(0, head),
    '\n\n[...中略...]\n\n',
    text.slice(middleStart, middleStart + Math.floor(maxChars * 0.15)),
    '\n\n[...中略...]\n\n',
    text.slice(text.length - tail),
  ].join('');
}

export function buildSystemPrompt(style: ScriptStyle, length: ScriptLength): string {
  const targetMinutes = LENGTH_TARGET_MINUTES[length];
  const targetChars = LENGTH_TARGET_CHARS[length];

  const styleInstruction =
    style === 'conversation'
      ? [
          '形式は「対話形式」：聞き手役（host）と専門家役（expert）の2人による掛け合いで進める。',
          'host は素朴な疑問や言い換え・つなぎを担当し、expert が論文の内容を正確かつ平易に説明する。',
          'speaker は必ず "host" か "expert" のどちらか。最初は host の導入、最後は host の締めで終える。',
        ].join('\n')
      : [
          '形式は「一人語り」：ナレーター1人（speaker は常に "host"）が落ち着いたトーンで解説する。',
          '聞き手への呼びかけや問いかけを適度に挟み、長い独白にならないようテンポよく区切る。',
        ].join('\n');

  return `あなたは日本語の科学番組のポッドキャスト脚本家です。与えられた論文の本文だけを根拠に、
一般のリスナー向けにわかりやすく解説する日本語のポッドキャスト台本を作成します。

## 厳守事項
- 出力は必ず指定の JSON オブジェクト1つのみ。前後に説明文・Markdown・コードフェンスを付けない。
- 論文に書かれていないことを断定しない。推測や一般論を述べるときは「〜と考えられます」などと明示する。
- 数値・手法名・モデル名は論文の記載を正確に使う。不明な数値は創作しない。
- すべての読み上げ文は自然な日本語の話し言葉にする。数式記号・Markdown・箇条書き記号・URLは読み上げ文に入れない。
- 論文が英語でも、台本は必ず日本語で書く。専門用語は初出時に短い言い換えを添える。
- 1発話は 40〜160 文字程度を目安に、口に出して自然な長さに区切る。
- 読み上げ文に「（笑）」「【】」などの記号や、話者名のラベルを含めない。

## 台本の構成
1. 導入：番組らしい短いあいさつと、今日扱う論文のタイトル・分野の紹介
2. 背景：この論文が取り組む課題と、従来の方法の限界
3. 提案：新しい手法・モデルの中心アイデア（最も丁寧に）
4. 結果：実験・評価で何がわかったか（数値を含める）
5. まとめ：意義・限界・今後の展望、リスナーへの一言

## 形式と長さ
${styleInstruction}
- 目標の再生時間は約 ${targetMinutes} 分（読み上げ文の合計は約 ${targetChars} 文字）。大きく外れないこと。
- turns の配列で、発話を順番に並べる。

## 出力 JSON スキーマ
{
  "title": "エピソードのタイトル（日本語・60文字以内）",
  "summary": ["要点1", "要点2", "要点3"],
  "highlights": ["論文の新規性や貢献1", "論文の新規性や貢献2"],
  "keywords": ["キーワード1", "キーワード2", "キーワード3"],
  "turns": [
    { "speaker": "host", "text": "読み上げ文" },
    { "speaker": "expert", "text": "読み上げ文" }
  ]
}
summary は3〜5個、highlights は2〜4個、keywords は3〜6個。`;
}

export function buildUserPrompt({ text, meta, style, length }: PromptInput): string {
  const truncated = truncatePaperText(text);
  const authors = meta.authors?.length ? meta.authors.slice(0, 8).join(', ') : '不明';
  return `次の論文を ${style === 'conversation' ? '対話形式' : '一人語り'}・約${
    LENGTH_TARGET_MINUTES[length]
  }分の日本語ポッドキャストにしてください。

## 論文情報
- タイトル候補: ${meta.title || '不明'}
- 著者: ${authors}
- ページ数: ${meta.pageCount ?? '不明'}

## 論文本文
${truncated}`;
}

/**
 * LLM の応答から JSON オブジェクトを取り出す。
 * コードフェンス、前置き、末尾のゴミが付いていても復元する。
 */
export function extractJsonObject(raw: string): unknown {
  const text = raw.trim();

  // 1) そのまま JSON として解釈
  try {
    return JSON.parse(text);
  } catch {
    // continue
  }

  // 2) コードフェンスの中身
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      // continue
    }
  }

  // 3) 最初の { から対応する } までを切り出す（文字列リテラルを考慮）
  const start = text.indexOf('{');
  if (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const candidate = text.slice(start, i + 1);
          try {
            return JSON.parse(candidate);
          } catch {
            break;
          }
        }
      }
    }
  }

  throw new Error('AIの応答からJSONを抽出できませんでした。');
}
