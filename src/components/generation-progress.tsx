'use client';

import type { GenerationProgress } from '@/hooks/use-podcast';
import { Icon } from './icons';

interface GenerationProgressProps {
  progress: GenerationProgress;
  busy: boolean;
}

const STEPS: { stage: GenerationProgress['stage']; label: string }[] = [
  { stage: 'script', label: '台本' },
  { stage: 'speech', label: '音声' },
  { stage: 'saving', label: '保存' },
  { stage: 'done', label: '完成' },
];

export function GenerationProgressView({ progress, busy }: GenerationProgressProps) {
  if (!busy && progress.stage !== 'done') return null;

  const percent = Math.round(Math.max(0, Math.min(1, progress.ratio)) * 100);
  const currentIndex = STEPS.findIndex((s) => s.stage === progress.stage);
  const elapsed = progress.elapsedSec ?? 0;
  const elapsedLabel = elapsed >= 60 ? `${Math.floor(elapsed / 60)}分${String(elapsed % 60).padStart(2, '0')}秒` : `${elapsed}秒`;
  const slowHint =
    busy && progress.stage === 'script' && !progress.streamChars && elapsed >= 20
      ? 'AIの応答を待っています。45秒間応答が無い場合は自動的に打ち切り、再試行します。'
      : busy && progress.stage === 'script' && progress.streamChars && elapsed >= 45
        ? '生成が長引いています。受信中の文字数が増えていれば進行中です。'
        : null;

  return (
    <section className="card p-5 sm:p-6 fade-up" aria-live="polite" aria-label="生成の進捗">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {busy ? (
            <Icon name="Loader2" className="h-5 w-5 animate-spin text-accent shrink-0" />
          ) : (
            <Icon name="CheckCircle2" className="h-5 w-5 text-emerald-600 shrink-0" />
          )}
          <p className="text-sm sm:text-base font-semibold truncate">{progress.message || '処理しています…'}</p>
        </div>
        <span className="shrink-0 text-right">
          <span className="block text-xs font-mono text-ink-soft">{percent}%</span>
          {busy ? <span className="block text-[11px] font-mono text-ink-soft">経過 {elapsedLabel}</span> : null}
        </span>
      </div>

      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
        <div
          className="h-full rounded-full bg-gradient-to-r from-orange-600 to-amber-500 transition-[width] duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>

      {slowHint ? (
        <p className="mt-2.5 text-xs text-ink-soft leading-relaxed" role="status">
          {slowHint}
        </p>
      ) : null}

      <ol className="mt-4 flex items-center justify-between text-xs">
        {STEPS.map((step, index) => {
          const done = currentIndex > index || progress.stage === 'done';
          const active = currentIndex === index && busy;
          return (
            <li key={step.stage} className="flex items-center gap-1.5">
              <span
                className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${
                  done || active ? 'bg-accent text-white' : 'bg-surface-muted text-ink-soft'
                }`}
              >
                {done ? <Icon name="Check" className="h-3 w-3" /> : index + 1}
              </span>
              <span className={done || active ? 'font-semibold' : 'text-ink-soft'}>{step.label}</span>
              {index < STEPS.length - 1 ? <span className="mx-1 text-border">—</span> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
