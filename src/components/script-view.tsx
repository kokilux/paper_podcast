'use client';

import { useState } from 'react';
import type { Episode } from '@/lib/types';
import { Icon } from './icons';

interface ScriptViewProps {
  episode: Episode;
}

export function ScriptView({ episode }: ScriptViewProps) {
  const [expanded, setExpanded] = useState(false);
  const [showAllTurns, setShowAllTurns] = useState(false);
  const { script } = episode;

  if (!expanded) {
    return (
      <section className="card p-5 sm:p-6" aria-label="台本と要点">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-serif text-lg font-bold flex items-center gap-2">
            <Icon name="ListMusic" className="h-5 w-5 text-accent" />
            要点と台本
          </h2>
          <button type="button" className="btn btn-ghost text-sm" onClick={() => setExpanded(true)}>
            台本を読む
            <Icon name="ChevronRight" />
          </button>
        </div>

        {script.summary.length > 0 ? (
          <ul className="mt-4 space-y-2">
            {script.summary.map((item, i) => (
              <li key={i} className="flex items-start gap-2 text-sm leading-relaxed">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-bold text-accent">
                  {i + 1}
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {script.highlights.length > 0 ? (
          <div className="mt-4 rounded-xl bg-surface-muted/70 px-4 py-3">
            <p className="text-xs font-semibold text-ink-soft mb-1.5">この論文の新規性・貢献</p>
            <ul className="space-y-1.5">
              {script.highlights.map((item, i) => (
                <li key={i} className="flex items-start gap-2 text-sm leading-relaxed">
                  <Icon name="Sparkles" className="mt-1 h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {script.keywords.length > 0 ? (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {script.keywords.map((kw) => (
              <span key={kw} className="pill pill-muted">
                {kw}
              </span>
            ))}
          </div>
        ) : null}
      </section>
    );
  }

  const visibleTurns = showAllTurns ? script.turns : script.turns.slice(0, 12);

  return (
    <section className="card p-5 sm:p-6 fade-up" aria-label="台本全文">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold flex items-center gap-2">
          <Icon name="BookOpenText" className="h-5 w-5 text-accent" />
          台本
        </h2>
        <button type="button" className="btn btn-ghost text-sm" onClick={() => setExpanded(false)}>
          閉じる
          <Icon name="X" />
        </button>
      </div>

      {script.summary.length > 0 ? (
        <p className="mt-3 text-sm text-ink-soft leading-relaxed">{script.summary.join(' ')}</p>
      ) : null}

      <ol className="mt-4 space-y-3">
        {visibleTurns.map((turn, i) => (
          <li key={i} className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${
                turn.speaker === 'expert' ? 'bg-sky-100 text-sky-800' : 'bg-orange-100 text-orange-800'
              }`}
            >
              {turn.speaker === 'expert' ? '専門家' : '聞き手'}
            </span>
            <p className="text-sm leading-relaxed">{turn.text}</p>
          </li>
        ))}
      </ol>

      {script.turns.length > 12 ? (
        <button type="button" className="btn btn-secondary mt-4 text-sm" onClick={() => setShowAllTurns((v) => !v)}>
          {showAllTurns ? '折りたたむ' : `残り ${script.turns.length - 12} 発話を表示`}
        </button>
      ) : null}
    </section>
  );
}
