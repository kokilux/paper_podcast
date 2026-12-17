'use client';

import { Icon } from './icons';

interface AppHeaderProps {
  aiReady: boolean;
  onOpenSettings: () => void;
  onGoHome: () => void;
}

export function AppHeader({ aiReady, onOpenSettings, onGoHome }: AppHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-border/70 bg-background/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <button type="button" className="flex items-center gap-2.5 text-left" onClick={onGoHome} aria-label="PaperCast ホーム">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-600 to-amber-500 text-white shadow-md shadow-orange-600/25">
            <Icon name="Headphones" className="h-5 w-5" />
          </span>
          <span>
            <span className="block font-serif text-lg font-bold leading-none tracking-tight">PaperCast</span>
            <span className="mt-0.5 block text-[11px] text-ink-soft">論文を日本語ポッドキャストに</span>
          </span>
        </button>

        <div className="flex items-center gap-2">
          <span className={`pill ${aiReady ? 'pill-success' : 'pill-muted'} hidden sm:inline-flex`}>
            <span className={`inline-block h-1.5 w-1.5 rounded-full ${aiReady ? 'bg-emerald-600' : 'bg-stone-400'}`} />
            {aiReady ? 'AI生成 有効' : '簡易モード'}
          </span>
          <button type="button" className="btn btn-secondary text-sm" onClick={onOpenSettings}>
            <Icon name="Settings" />
            <span className="hidden sm:inline">設定</span>
          </button>
        </div>
      </div>
    </header>
  );
}
