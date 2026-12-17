'use client';

import { useState } from 'react';
import type { AppSettings, LlmProvider } from '@/lib/types';
import { PROVIDER_PRESETS, applyProviderPreset, hasUsableApiKey } from '@/lib/defaults';
import { ApiClientError, requestScript } from '@/lib/api-client';
import { IS_STATIC_EXPORT } from '@/lib/base-path';
import { SAMPLE_PAPER_META, SAMPLE_PAPER_TEXT } from '@/lib/sample';
import { Icon } from './icons';

interface SettingsPanelProps {
  settings: AppSettings;
  onChange: (patch: Partial<AppSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}

export function SettingsPanel({ settings, onChange, onReset, onClose }: SettingsPanelProps) {
  const [showKey, setShowKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<{ ok: boolean; message: string } | null>(null);
  const preset = PROVIDER_PRESETS[settings.provider];
  const isCustom = settings.provider === 'custom';

  const probe = async () => {
    if (!hasUsableApiKey(settings)) {
      setProbeResult({ ok: false, message: 'APIキー（またはカスタムURL・モデル名）を入力してください。' });
      return;
    }
    setProbing(true);
    setProbeResult(null);
    try {
      const result = await requestScript({
        text: SAMPLE_PAPER_TEXT,
        meta: { title: SAMPLE_PAPER_META.title, pageCount: SAMPLE_PAPER_META.pageCount, authors: SAMPLE_PAPER_META.authors },
        provider: settings.provider,
        apiKey: settings.provider === 'custom' ? settings.llmApiKey : settings.apiKey,
        model: settings.llmModel || preset.llmModel,
        baseUrl: settings.provider === 'custom' ? settings.llmBaseUrl : undefined,
        style: 'conversation',
        length: 'short',
      });
      setProbeResult({ ok: true, message: `接続OK（モデル: ${result.model}）` });
    } catch (error) {
      const message = error instanceof ApiClientError ? error.message : '接続テストに失敗しました。';
      setProbeResult({ ok: false, message });
    } finally {
      setProbing(false);
    }
  };

  const update = (patch: Partial<AppSettings>) => {
    setProbeResult(null);
    onChange(patch);
  };

  const switchProvider = (provider: LlmProvider) => {
    const next = applyProviderPreset(settings, provider);
    // 設定パネルではプロバイダー切り替え時にモデル・声・URLをプリセットへ寄せる
    update({
      provider: next.provider,
      llmModel: next.llmModel,
      llmBaseUrl: next.llmBaseUrl,
      llmApiKey: next.llmApiKey,
      ttsModel: next.ttsModel,
      ttsBaseUrl: next.ttsBaseUrl,
      ttsApiKey: next.ttsApiKey,
      voiceHost: next.voiceHost,
      voiceExpert: next.voiceExpert,
      instructions: next.instructions,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-stone-900/30 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="設定">
      <button type="button" className="absolute inset-0 cursor-default" aria-label="設定を閉じる" onClick={onClose} />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col overflow-y-auto bg-surface shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-surface/95 px-5 py-4 backdrop-blur">
          <h2 className="font-serif text-lg font-bold flex items-center gap-2">
            <Icon name="Settings" className="h-5 w-5 text-accent" />
            設定
          </h2>
          <button type="button" className="btn btn-ghost p-2" onClick={onClose} aria-label="閉じる">
            <Icon name="X" className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 px-5 py-5">
          <div>
            <span className="field-label">動作モード</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={`rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                  settings.mode === 'auto' ? 'border-accent bg-accent-soft' : 'border-border bg-surface hover:bg-surface-muted'
                }`}
                onClick={() => update({ mode: 'auto' })}
              >
                <span className="block font-semibold">AIで生成</span>
                <span className="mt-0.5 block text-xs text-ink-soft">APIキーを使って本格的な解説を生成</span>
              </button>
              <button
                type="button"
                className={`rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                  settings.mode === 'demo' ? 'border-accent bg-accent-soft' : 'border-border bg-surface hover:bg-surface-muted'
                }`}
                onClick={() => update({ mode: 'demo' })}
              >
                <span className="block font-semibold">簡易モード</span>
                <span className="mt-0.5 block text-xs text-ink-soft">キー不要。端末の読み上げで再生</span>
              </button>
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="provider">
              AIプロバイダー
            </label>
            <select
              id="provider"
              className="field"
              value={settings.provider}
              onChange={(e) => switchProvider(e.target.value as LlmProvider)}
              disabled={settings.mode === 'demo'}
            >
              <option value="gemini">Google Gemini（台本＋日本語音声）</option>
              <option value="openai">OpenAI（台本＋音声）</option>
              <option value="custom">カスタム（OpenAI互換エンドポイント）</option>
            </select>
            <p className="mt-1.5 text-xs text-ink-soft">{preset.description}</p>
          </div>

          {!isCustom ? (
            <div>
              <label className="field-label" htmlFor="api-key">
                {preset.keyLabel}
              </label>
              <div className="relative">
                <input
                  id="api-key"
                  className="field pr-10"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={preset.keyPlaceholder}
                  value={settings.apiKey}
                  onChange={(e) => update({ apiKey: e.target.value.trim() })}
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-2 flex items-center px-1 text-ink-soft hover:text-foreground"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? 'キーを隠す' : 'キーを表示'}
                >
                  <Icon name={showKey ? 'EyeOff' : 'Eye'} />
                </button>
              </div>
              <p className="mt-1.5 text-xs text-ink-soft leading-relaxed">
                キーはブラウザにのみ保存され、台本・音声の生成時にAPIへ直接転送されます。
                {preset.keyUrl ? (
                  <>
                    {' '}
                    <a href={preset.keyUrl} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">
                      キーを取得する
                    </a>
                  </>
                ) : null}
              </p>
            </div>
          ) : (
            <>
              <div>
                <label className="field-label" htmlFor="llm-base-url">
                  チャットAPI ベースURL
                </label>
                <input
                  id="llm-base-url"
                  className="field"
                  placeholder="https://your-gateway.example.com/v1"
                  value={settings.llmBaseUrl}
                  onChange={(e) => update({ llmBaseUrl: e.target.value.trim() })}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="llm-model">
                  チャットモデル名
                </label>
                <input
                  id="llm-model"
                  className="field"
                  placeholder="例: llama3.1:70b / gpt-5-mini"
                  value={settings.llmModel}
                  onChange={(e) => update({ llmModel: e.target.value.trim() })}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="llm-api-key">
                  チャットAPIキー（任意）
                </label>
                <input
                  id="llm-api-key"
                  className="field"
                  type="password"
                  autoComplete="off"
                  placeholder="不要なら空欄"
                  value={settings.llmApiKey}
                  onChange={(e) => update({ llmApiKey: e.target.value.trim() })}
                />
              </div>
            </>
          )}

          <div className="rounded-xl bg-surface-muted/70 px-3.5 py-3 text-xs text-ink-soft leading-relaxed">
            <p className="font-semibold text-foreground mb-1">使われ方</p>
            <p>台本生成はプロバイダーに応じて {isCustom ? 'カスタムのチャットAPI' : preset.label} を利用します。音声合成は {preset.ttsProvider === 'gemini' ? 'Gemini TTS' : 'OpenAI Speech'} を利用します。キーが未設定のときは簡易モードで動作します。</p>
            {IS_STATIC_EXPORT ? (
              <p className="mt-1.5">
                このアプリは静的サイト（GitHub Pages）として配信されており、サーバーを持ちません。PDFの解析・台本生成・音声合成はすべてブラウザ内で完結し、キーは選択したAIプロバイダーにのみ直接送信されます。リポジトリや配信ファイルにキーは一切含まれません。
              </p>
            ) : null}
          </div>

          <div>
            <button type="button" className="btn btn-secondary text-sm w-full" onClick={() => void probe()} disabled={probing}>
              {probing ? <Icon name="Loader2" className="animate-spin" /> : <Icon name="CheckCircle2" />}
              {probing ? '接続を確認しています…' : '接続をテスト（サンプル台本を1回生成）'}
            </button>
            {probeResult ? (
              <p
                className={`mt-2 text-xs leading-relaxed ${probeResult.ok ? 'text-emerald-700' : 'text-red-700'}`}
                role="status"
              >
                {probeResult.message}
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] text-ink-soft">
                少量のAPI利用料が発生する場合があります。
              </p>
            )}
          </div>

          <div className="border-t border-border pt-4">
            <button
              type="button"
              className="btn btn-ghost text-sm px-0"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <Icon name="ChevronRight" className={`transition-transform ${showAdvanced ? 'rotate-90' : ''}`} />
              詳細設定（モデル名・声・話し方）
            </button>
          </div>

          {showAdvanced ? (
            <div className="space-y-4 fade-up">
              <div>
                <label className="field-label" htmlFor="llm-model-advanced">
                  台本生成モデル
                </label>
                <input
                  id="llm-model-advanced"
                  className="field"
                  value={settings.llmModel}
                  onChange={(e) => update({ llmModel: e.target.value.trim() })}
                  placeholder={preset.llmModel || 'model-name'}
                />
              </div>

              <div>
                <label className="field-label" htmlFor="tts-model">
                  音声合成モデル
                </label>
                <input
                  id="tts-model"
                  className="field"
                  value={settings.ttsModel}
                  onChange={(e) => update({ ttsModel: e.target.value.trim() })}
                  placeholder={preset.ttsModel}
                />
                <p className="mt-1 text-xs text-ink-soft">
                  {preset.ttsProvider === 'gemini'
                    ? '例: gemini-3.8-flash-tts（高品質）/ gemini-3.8-flash-lite-tts（高速）'
                    : '例: gpt-4o-mini-tts / tts-1 / tts-1-hd'}
                </p>
              </div>

              {isCustom ? (
                <div>
                  <label className="field-label" htmlFor="tts-base-url">
                    音声API ベースURL
                  </label>
                  <input
                    id="tts-base-url"
                    className="field"
                    placeholder="https://your-gateway.example.com/v1"
                    value={settings.ttsBaseUrl}
                    onChange={(e) => update({ ttsBaseUrl: e.target.value.trim() })}
                  />
                  <label className="field-label mt-3" htmlFor="tts-api-key">
                    音声APIキー（任意）
                  </label>
                  <input
                    id="tts-api-key"
                    className="field"
                    type="password"
                    autoComplete="off"
                    placeholder="不要なら空欄"
                    value={settings.ttsApiKey}
                    onChange={(e) => update({ ttsApiKey: e.target.value.trim() })}
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="field-label" htmlFor="voice-host">
                    聞き手の声
                  </label>
                  <input
                    id="voice-host"
                    className="field"
                    list="voice-suggestions"
                    value={settings.voiceHost}
                    onChange={(e) => update({ voiceHost: e.target.value.trim() })}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="voice-expert">
                    専門家の声
                  </label>
                  <input
                    id="voice-expert"
                    className="field"
                    list="voice-suggestions"
                    value={settings.voiceExpert}
                    onChange={(e) => update({ voiceExpert: e.target.value.trim() })}
                  />
                </div>
                <datalist id="voice-suggestions">
                  {preset.voiceSuggestions.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="field-label" htmlFor="instructions">
                  話し方の指示
                </label>
                <textarea
                  id="instructions"
                  className="field h-24 resize-y text-xs"
                  value={settings.instructions}
                  onChange={(e) => update({ instructions: e.target.value })}
                />
                <p className="mt-1 text-xs text-ink-soft">
                  OpenAI では instructions、Gemini ではスタイル指定として使われます。
                </p>
              </div>
            </div>
          ) : null}

          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 accent-[var(--accent)]"
              checked={settings.rememberKeys}
              onChange={(e) => update({ rememberKeys: e.target.checked })}
            />
            <span>
              この端末にAPIキーを保存する
              <span className="block text-xs text-ink-soft">
                チェックを外すと、ページを閉じたときにキーが破棄されます。
              </span>
            </span>
          </label>

          <div className="border-t border-border pt-4">
            <button
              type="button"
              className="btn btn-secondary text-sm"
              onClick={() => {
                onReset();
                setProbeResult(null);
              }}
            >
              <Icon name="RotateCcw" />
              設定を初期化
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
