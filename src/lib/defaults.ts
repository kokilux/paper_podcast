import type { AppSettings, LlmProvider, ScriptLength, ScriptStyle, TtsProvider } from './types';

/**
 * プロバイダーごとの既定値。
 * モデル名は将来変わる可能性があるため、UI から自由に編集できるようにしている。
 */
export interface ProviderPreset {
  id: LlmProvider;
  label: string;
  description: string;
  llmModel: string;
  llmBaseUrl: string;
  ttsProvider: Exclude<TtsProvider, 'browser'>;
  ttsModel: string;
  ttsBaseUrl: string;
  voiceHost: string;
  voiceExpert: string;
  voiceSuggestions: string[];
  instructions: string;
  keyLabel: string;
  keyUrl: string;
  keyPlaceholder: string;
}

export const PROVIDER_PRESETS: Record<LlmProvider, ProviderPreset> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    description: '1つのAPIキーで台本生成と日本語音声合成の両方ができます。無料枠は台本生成が1日20回、音声合成が1日10回程度です。',
    llmModel: 'gemini-4-hydrogen',
    llmBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    ttsProvider: 'gemini',
    ttsModel: 'gemini-3.8-flash-tts',
    ttsBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    voiceHost: 'Kore',
    voiceExpert: 'Puck',
    voiceSuggestions: [
      'Kore',
      'Puck',
      'Zephyr',
      'Charon',
      'Aoede',
      'Fenrir',
      'Leda',
      'Orus',
      'Callirrhoe',
      'Iapetus',
      'Achernar',
      'Sulafat',
    ],
    instructions: '親しみやすく落ち着いた、聞き取りやすい日本語のポッドキャスト番組風に話してください。',
    keyLabel: 'Gemini API キー',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPlaceholder: 'AIza...',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    description: 'GPT で台本を生成し、OpenAI の音声合成で読み上げます（日本語は Gemini よりやや不自然め）。',
    llmModel: 'gpt-6.1-terra',
    llmBaseUrl: 'https://api.openai.com/v1',
    ttsProvider: 'openai',
    ttsModel: 'gpt-4o-mini-tts',
    ttsBaseUrl: 'https://api.openai.com/v1',
    voiceHost: 'nova',
    voiceExpert: 'onyx',
    voiceSuggestions: ['nova', 'onyx', 'alloy', 'ash', 'coral', 'echo', 'fable', 'sage', 'shimmer', 'marin', 'cedar'],
    instructions: '落ち着いた、聞き取りやすい日本語のポッドキャスト番組風に話してください。',
    keyLabel: 'OpenAI API キー',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyPlaceholder: 'sk-...',
  },
  custom: {
    id: 'custom',
    label: 'カスタム（OpenAI互換）',
    description: 'OpenAI 互換のチャットAPI・音声APIを提供する任意のゲートウェイ（Ollama / vLLM / 自前プロキシなど）に接続します。',
    llmModel: '',
    llmBaseUrl: '',
    ttsProvider: 'openai',
    ttsModel: 'tts-1',
    ttsBaseUrl: '',
    voiceHost: 'nova',
    voiceExpert: 'onyx',
    voiceSuggestions: ['nova', 'onyx', 'alloy', 'ash', 'coral', 'echo', 'fable', 'sage', 'shimmer'],
    instructions: '落ち着いた、聞き取りやすい日本語のポッドキャスト番組風に話してください。',
    keyLabel: 'API キー（任意）',
    keyUrl: '',
    keyPlaceholder: 'sk-... / 不要なら空欄',
  },
};

/** Gemini の無料枠が枯渇/混雑したときの緊急フォールバック先（無料枠が大きい Flash-Lite）。 */
export const GEMINI_FALLBACK_LLM_MODEL = 'gemini-3.5-flash-lite';

export const DEFAULT_SETTINGS: AppSettings = {
  mode: 'auto',
  provider: 'gemini',
  apiKey: '',
  llmModel: PROVIDER_PRESETS.gemini.llmModel,
  llmBaseUrl: '',
  llmApiKey: '',
  ttsModel: PROVIDER_PRESETS.gemini.ttsModel,
  ttsBaseUrl: '',
  ttsApiKey: '',
  voiceHost: PROVIDER_PRESETS.gemini.voiceHost,
  voiceExpert: PROVIDER_PRESETS.gemini.voiceExpert,
  instructions: PROVIDER_PRESETS.gemini.instructions,
  style: 'conversation',
  length: 'standard',
  rememberKeys: true,
};

export const STYLE_OPTIONS: { id: ScriptStyle; label: string; description: string }[] = [
  {
    id: 'conversation',
    label: '対話形式',
    description: '聞き手と専門家が掛け合いながら解説します。',
  },
  {
    id: 'solo',
    label: '一人語り',
    description: 'ナレーターが落ち着いたトーンで1人で解説します。',
  },
];

export const LENGTH_OPTIONS: { id: ScriptLength; label: string; description: string; minutes: string }[] = [
  { id: 'short', label: 'ショート', description: '要点だけを手早く', minutes: '約3分' },
  { id: 'standard', label: 'スタンダード', description: '背景・手法・結果をバランスよく', minutes: '約6分' },
  { id: 'deep', label: 'ディープ', description: '限界や関連研究まで踏み込む', minutes: '約10分' },
];

export const LENGTH_TARGET_MINUTES: Record<ScriptLength, number> = {
  short: 3,
  standard: 6,
  deep: 10,
};

/** 表示用の文字数目標（日本語の読み上げ速度の目安: 約360文字/分）。 */
export const LENGTH_TARGET_CHARS: Record<ScriptLength, number> = {
  short: 1100,
  standard: 2200,
  deep: 3600,
};

/** 切り替え時に対応するプリセットの値を返す。 */
export function applyProviderPreset(current: AppSettings, provider: LlmProvider): AppSettings {
  const preset = PROVIDER_PRESETS[provider];
  return {
    ...current,
    provider,
    llmModel: preset.llmModel,
    llmBaseUrl: provider === 'custom' ? current.llmBaseUrl : '',
    llmApiKey: provider === 'custom' ? current.llmApiKey : '',
    ttsModel: preset.ttsModel,
    ttsBaseUrl: provider === 'custom' ? current.ttsBaseUrl : '',
    ttsApiKey: provider === 'custom' ? current.ttsApiKey : '',
    voiceHost: preset.voiceHost,
    voiceExpert: preset.voiceExpert,
    instructions: preset.instructions,
  };
}

export function hasUsableApiKey(settings: AppSettings): boolean {
  if (settings.provider === 'custom') {
    return Boolean(settings.llmBaseUrl.trim() && settings.llmModel.trim());
  }
  return settings.apiKey.trim().length > 0;
}
