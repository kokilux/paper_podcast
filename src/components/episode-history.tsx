'use client';

import type { Episode } from '@/lib/types';
import { formatDuration } from '@/lib/text';
import { Icon } from './icons';

interface EpisodeHistoryProps {
  episodes: Episode[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  disabled?: boolean;
}

export function EpisodeHistory({ episodes, activeId, onSelect, onDelete, disabled }: EpisodeHistoryProps) {
  if (episodes.length === 0) {
    return (
      <section className="card p-5 sm:p-6" aria-label="保存したエピソード">
        <h2 className="font-serif text-lg font-bold flex items-center gap-2">
          <Icon name="ListMusic" className="h-5 w-5 text-accent" />
          保存したエピソード
        </h2>
        <p className="mt-3 text-sm text-ink-soft leading-relaxed">
          生成したポッドキャストは、この端末のブラウザ（IndexedDB）に保存されます。履歴からいつでも再生・ダウンロードできます。
        </p>
      </section>
    );
  }

  return (
    <section className="card p-5 sm:p-6" aria-label="保存したエピソード">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold flex items-center gap-2">
          <Icon name="ListMusic" className="h-5 w-5 text-accent" />
          保存したエピソード
        </h2>
        <span className="pill pill-muted">{episodes.length} 件</span>
      </div>

      <ul className="mt-4 space-y-2.5">
        {episodes.map((ep) => {
          const active = ep.id === activeId;
          return (
            <li key={ep.id}>
              <div
                className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 transition ${
                  active ? 'border-accent bg-accent-soft/60' : 'border-border bg-surface hover:bg-surface-muted'
                }`}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => onSelect(ep.id)}
                  disabled={disabled}
                  aria-current={active ? 'true' : undefined}
                >
                  <span className="block truncate text-sm font-semibold">{ep.script.title || ep.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-ink-soft">
                    <span>{new Date(ep.createdAt).toLocaleString('ja-JP', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                    {ep.durationSec ? <span>{formatDuration(ep.durationSec)}</span> : null}
                    <span>{ep.mode === 'ai' ? ep.provider : '簡易モード'}</span>
                    {ep.audio ? <span>音声あり</span> : <span>読み上げ</span>}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost p-2 shrink-0 text-ink-soft hover:text-red-700"
                  onClick={() => onDelete(ep.id)}
                  aria-label={`「${ep.script.title || ep.title}」を削除`}
                  title="削除"
                >
                  <Icon name="Trash2" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[11px] text-ink-soft">
        履歴はこのブラウザにのみ保存されています（サーバーには送信されません）。
      </p>
    </section>
  );
}
