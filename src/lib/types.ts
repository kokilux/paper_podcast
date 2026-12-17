/**
 * アプリ全体で共有する型定義。
 * クライアント（ブラウザ）とサーバー（Route Handler）の両方から import する。
 */

export const LLM_PROVIDERS = ['gemini', 'openai', 'custom'] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

export const TTS_PROVIDERS = ['gemini', 'openai', 'browser'] as const;
export type TtsProvider = (typeof TTS_PROVIDERS)[number];

export const SCRIPT_STYLES = ['conversation', 'solo'] as const;
export type ScriptStyle = (typeof SCRIPT_STYLES)[number];

export const SCRIPT_LENGTHS = ['short', 'standard', 'deep'] as const;
export type ScriptLength = (typeof SCRIPT_LENGTHS)[number];

export const SPEAKERS = ['host', 'expert'] as const;
export type Speaker = (typeof SPEAKERS)[number];

/** 台本の1発話。 */
export interface ScriptTurn {
  speaker: Speaker;
  text: string;
}

/** AI が生成するポッドキャスト台本。 */
export interface PodcastScript {
  /** エピソードのタイトル（日本語） */
  title: string;
  /** 3〜5個の要点箇条書き（日本語） */
  summary: string[];
  /** 論文の新規性・貢献（日本語） */
  highlights: string[];
  /** キーワード */
  keywords: string[];
  /** 実際に読み上げる発話の並び */
  turns: ScriptTurn[];
}

/** 論文から取り出したメタ情報。 */
export interface PaperMeta {
  title: string;
  fileName?: string;
  pageCount?: number;
  charCount?: number;
  authors?: string[];
}

/** /api/script のリクエスト。 */
export interface ScriptRequest {
  text: string;
  meta: PaperMeta;
  provider: LlmProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  style: ScriptStyle;
  length: ScriptLength;
}

/** /api/script のレスポンス。 */
export interface ScriptResponse {
  script: PodcastScript;
  model: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

/** 音声合成の1セグメント（読み上げテキストの塊）。 */
export interface SpeechSegment {
  speaker: Speaker;
  text: string;
  /** このセグメントで使う声（プロバイダーごとの声名） */
  voice: string;
}

/** /api/speech のリクエスト。 */
export interface SpeechRequest {
  segments: SpeechSegment[];
  provider: Exclude<TtsProvider, 'browser'>;
  apiKey: string;
  model: string;
  baseUrl?: string;
  /** 話し方の指示（OpenAI の instructions / Gemini の style） */
  instructions?: string;
}

/** /api/speech のレスポンス。 */
export interface SpeechClip {
  speaker: Speaker;
  text: string;
  /** WAV（または audio/*）の base64 */
  audioBase64: string;
  mime: string;
}

export interface SpeechResponse {
  clips: SpeechClip[];
  model: string;
}

/** 保存済みエピソード。 */
export interface Episode {
  id: string;
  createdAt: number;
  updatedAt: number;
  title: string;
  authors: string[];
  sourceName: string;
  pageCount: number;
  mode: 'ai' | 'demo';
  provider: string;
  model: string;
  style: ScriptStyle;
  length: ScriptLength;
  script: PodcastScript;
  /** 完成した音声（WAV）。ブラウザ読み上げのみの場合は undefined */
  audio?: Blob;
  audioMime?: string;
  durationSec?: number;
  /** 音声生成に使った声の名前（表示用） */
  voices?: { host: string; expert: string };
}

/** ブラウザに保存する設定。 */
export interface AppSettings {
  /** 'auto' = APIキーがあればAI、なければ簡易モード */
  mode: 'auto' | 'demo';
  provider: LlmProvider;
  /** gemini / openai で共通のAPIキー */
  apiKey: string;
  llmModel: string;
  llmBaseUrl: string;
  llmApiKey: string;
  ttsModel: string;
  ttsBaseUrl: string;
  ttsApiKey: string;
  voiceHost: string;
  voiceExpert: string;
  instructions: string;
  style: ScriptStyle;
  length: ScriptLength;
  rememberKeys: boolean;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
}
