'use client';

import type { AppSettings, PaperMeta, ScriptLength, ScriptStyle } from '@/lib/types';
import { LENGTH_OPTIONS, PROVIDER_PRESETS, STYLE_OPTIONS, hasUsableApiKey } from '@/lib/defaults';
import { Icon } from './icons';

interface GenerateControlsProps {
  settings: AppSettings;
  onChange: (patch: Partial<AppSettings>) => void;
  hasPaper: boolean;
  busy: boolean;
  onGenerate: () => void;
  onCancel: () => void;
  onOpenSettings: () => void;
  error: string | null;
  paperMeta: PaperMeta | null;
  busyLabel: string | null;
}

export function GenerateControls({
  settings,
  onChange,
  hasPaper,
  busy,
  onGenerate,
  onCancel,
  onOpenSettings,
  error,
  paperMeta,
  busyLabel,
}: GenerateControlsProps) {
  const preset = PROVIDER_PRESETS[settings.provider];
  const aiReady = settings.mode !== 'demo' && hasUsableApiKey(settings);

  return (
    <section className="card p-5 sm:p-6" aria-label="ポッドキャスト生成">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold flex items-center gap-2">
          <Icon name="Wand2" className="h-5 w-5 text-accent" />
          ポッドキャストを作る
        </h2>
        {aiReady ? (
          <span className="pill pill-success">
            <Icon name="CheckCircle2" className="h-3.5 w-3.5" />
            {preset.label} で生成
          </span>
        ) : (
          <span className="pill pill-muted">
            <Icon name="Sparkles" className="h-3.5 w-3.5" />
            簡易モード（キー不要）
          </span>
        )}
      </div>

      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <fieldset>
          <legend className="field-label">形式</legend>
          <div className="grid grid-cols-2 gap-2">
            {STYLE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={busy}
                onClick={() => onChange({ style: option.id as ScriptStyle })}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  settings.style === option.id ? 'border-accent bg-accent-soft' : 'border-border bg-surface hover:bg-surface-muted'
                }`}
              >
                <span className="block text-sm font-semibold">{option.label}</span>
                <span className="mt-0.5 block text-xs text-ink-soft leading-snug">{option.description}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="field-label">長さ</legend>
          <div className="grid grid-cols-3 gap-2">
            {LENGTH_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={busy}
                onClick={() => onChange({ length: option.id as ScriptLength })}
                title={option.description}
                className={`rounded-xl border px-2 py-2.5 text-center transition ${
                  settings.length === option.id ? 'border-accent bg-accent-soft' : 'border-border bg-surface hover:bg-surface-muted'
                }`}
              >
                <span className="block text-sm font-semibold">{option.label}</span>
                <span className="mt-0.5 block text-[11px] text-ink-soft">{option.minutes}</span>
              </button>
            ))}
          </div>
        </fieldset>
      </div>

      {!aiReady ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-muted/70 px-3.5 py-3 text-xs text-ink-soft">
          <span className="leading-relaxed">
            今は<strong className="text-foreground">簡易モード</strong>です。論文の見出しから台本を組み立て、端末の読み上げで再生します。
            APIキーを設定すると、AIによる自然な日本語解説と高品質な音声が使えます。
          </span>
          <button type="button" className="btn btn-secondary text-xs py-1.5" onClick={onOpenSettings} disabled={busy}>
            <Icon name="KeyRound" />
            キーを設定
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" role="alert">
          <Icon name="AlertTriangle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="leading-relaxed">{error}</span>
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {busy ? (
          <>
            <button type="button" className="btn btn-secondary">
              <Icon name="Loader2" className="animate-spin" />
              {busyLabel ?? '生成しています…'}
            </button>
            <button type="button" className="btn btn-ghost text-sm" onClick={onCancel}>
              <Icon name="Square" className="h-3.5 w-3.5" />
              中止
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-primary text-base px-5 py-3"
            onClick={onGenerate}
            disabled={!hasPaper || busy}
            title={!hasPaper ? '先に論文PDFを読み込んでください' : undefined}
          >
            <Icon name="Sparkles" className="h-5 w-5" />
            ポッドキャストを生成
          </button>
        )}
        {hasPaper && paperMeta ? (
          <span className="text-xs text-ink-soft">
            「{paperMeta.title || '論文'}」から{settings.style === 'conversation' ? '対話形式' : '一人語り'}の解説を作成します
          </span>
        ) : null}
      </div>
    </section>
  );
}
