'use client';

import { useMemo, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { AudioPlayer } from '@/components/audio-player';
import { EpisodeHistory } from '@/components/episode-history';
import { GenerateControls } from '@/components/generate-controls';
import { GenerationProgressView } from '@/components/generation-progress';
import { Icon } from '@/components/icons';
import { PaperInput } from '@/components/paper-input';
import { ScriptView } from '@/components/script-view';
import { SettingsPanel } from '@/components/settings-panel';
import { usePodcast } from '@/hooks/use-podcast';
import { PROVIDER_PRESETS, hasUsableApiKey } from '@/lib/defaults';

export default function HomePage() {
  const podcast = usePodcast();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const aiReady = podcast.settings.mode !== 'demo' && hasUsableApiKey(podcast.settings);
  const hasPaper = Boolean(podcast.paperMeta && podcast.paperText.trim().length > 0);

  const busyLabel = useMemo(() => {
    switch (podcast.progress.stage) {
      case 'script':
        return '台本を作成中…';
      case 'speech':
        return '音声を合成中…';
      case 'saving':
        return '保存中…';
      default:
        return null;
    }
  }, [podcast.progress.stage]);

  const handleOpenSettings = () => setSettingsOpen(true);

  const busy = podcast.busy;

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader aiReady={aiReady} onOpenSettings={handleOpenSettings} onGoHome={podcast.resetWorkspace} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
        {!podcast.episode ? (
          <div className="mx-auto max-w-3xl space-y-6">
            <section className="pt-2 pb-1 text-center sm:pt-6">
              <span className="pill pill-accent mb-3">
                <Icon name="Sparkles" className="h-3.5 w-3.5" />
                PDF → 日本語ポッドキャスト
              </span>
              <h1 className="font-serif text-3xl sm:text-5xl font-bold leading-tight tracking-tight">
                論文を、耳でわかる
                <br className="hidden sm:block" />
                ポッドキャストに。
              </h1>
              <p className="mx-auto mt-4 max-w-xl text-sm sm:text-base text-ink-soft leading-relaxed">
                論文のPDFをドロップするだけ。AIが背景から手法・結果までをやさしく解説する日本語の音声を生成します。
                PDFはブラウザ内で解析され、サーバーには送信されません。
              </p>
            </section>

            <PaperInput
              paperText={podcast.paperText}
              paperMeta={podcast.paperMeta}
              onExtracted={podcast.applyExtractedPaper}
              onUseSample={podcast.useSamplePaper}
              onTextChange={podcast.setPaperText}
              disabled={busy}
              busy={busy}
            />

            {hasPaper ? (
              <GenerateControls
                settings={podcast.settings}
                onChange={podcast.updateSettings}
                hasPaper={hasPaper}
                busy={busy}
                onGenerate={() => void podcast.generatePodcast()}
                onCancel={podcast.cancel}
                onOpenSettings={handleOpenSettings}
                error={podcast.error}
                paperMeta={podcast.paperMeta}
                busyLabel={busyLabel}
              />
            ) : null}

            <GenerationProgressView progress={podcast.progress} busy={busy} />

            {podcast.episodes.length > 0 ? (
              <EpisodeHistory
                episodes={podcast.episodes}
                activeId={null}
                onSelect={(id) => void podcast.selectEpisode(id)}
                onDelete={(id) => void podcast.removeEpisode(id)}
                disabled={busy}
              />
            ) : null}
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="btn btn-ghost text-sm px-2" onClick={podcast.resetWorkspace}>
                  <Icon name="Plus" />
                  新しい論文で作る
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="pill pill-muted">
                    {podcast.episode.style === 'conversation' ? '対話形式' : '一人語り'}
                  </span>
                  <span className="pill pill-muted">
                    {podcast.episode.length === 'short' ? 'ショート' : podcast.episode.length === 'deep' ? 'ディープ' : 'スタンダード'}
                  </span>
                </div>
              </div>

              {podcast.error ? (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" role="alert">
                  <Icon name="AlertTriangle" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="leading-relaxed">{podcast.error}</span>
                </div>
              ) : null}

              <AudioPlayer episode={podcast.episode} audioUrl={podcast.audioUrl} />
              <ScriptView episode={podcast.episode} />
            </div>

            <aside className="space-y-6 lg:sticky lg:top-20 lg:self-start">
              <div className="card p-5">
                <h2 className="font-serif text-base font-bold mb-2">この論文について</h2>
                <p className="text-sm font-semibold leading-snug break-words">{podcast.episode.sourceName}</p>
                <p className="mt-1.5 text-xs text-ink-soft">
                  {podcast.episode.authors.length > 0 ? podcast.episode.authors.slice(0, 5).join(', ') : '著者情報なし'}
                </p>
                <p className="mt-1 text-xs text-ink-soft">
                  {podcast.episode.pageCount > 0 ? `${podcast.episode.pageCount} ページ` : ''}
                  {podcast.episode.mode === 'ai' ? ` ・ ${podcast.episode.provider}` : ' ・ 簡易モード'}
                </p>
              </div>

              <EpisodeHistory
                episodes={podcast.episodes}
                activeId={podcast.episode.id}
                onSelect={(id) => void podcast.selectEpisode(id)}
                onDelete={(id) => void podcast.removeEpisode(id)}
                disabled={busy}
              />
            </aside>
          </div>
        )}
      </main>

      <footer className="border-t border-border/70 py-5 text-center text-xs text-ink-soft">
        <p>
          PaperCast · 論文PDFはブラウザ内で処理 · APIキーは端末内にのみ保存
        </p>
      </footer>

      {settingsOpen ? (
        <SettingsPanel
          settings={podcast.settings}
          onChange={podcast.updateSettings}
          onReset={podcast.resetSettings}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
    </div>
  );
}
