'use client';

import { useCallback, useRef, useState } from 'react';
import type { PaperMeta } from '@/lib/types';
import { extractPdfText, PdfExtractError } from '@/lib/pdf-extract';
import { Icon } from './icons';

interface PaperInputProps {
  paperText: string;
  paperMeta: PaperMeta | null;
  onExtracted: (text: string, meta: PaperMeta) => void;
  onUseSample: () => void;
  onTextChange: (text: string) => void;
  disabled?: boolean;
  busy: boolean;
}

export function PaperInput({
  paperText,
  paperMeta,
  onExtracted,
  onUseSample,
  onTextChange,
  disabled,
  busy,
}: PaperInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractProgress, setExtractProgress] = useState<{ page: number; total: number } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const handleFile = useCallback(
    async (file: File) => {
      setLocalError(null);
      setExtracting(true);
      setExtractProgress(null);
      try {
        const extracted = await extractPdfText(file, (page, total) => setExtractProgress({ page, total }));
        onExtracted(extracted.text, {
          title: extracted.title ?? '',
          fileName: file.name,
          pageCount: extracted.pageCount,
          charCount: extracted.charCount,
          authors: extracted.authors,
        });
      } catch (error) {
        if (error instanceof PdfExtractError) {
          setLocalError(error.message);
        } else {
          setLocalError(
            `PDFの読み込み中にエラーが発生しました: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      } finally {
        setExtracting(false);
        setExtractProgress(null);
      }
    },
    [onExtracted],
  );

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragOver(false);
      if (disabled || extracting) return;
      const file = event.dataTransfer.files?.[0];
      if (file) void handleFile(file);
    },
    [disabled, extracting, handleFile],
  );

  const hasPaper = Boolean(paperMeta && paperText.trim().length > 0);
  const charCount = paperText.replace(/\s+/g, '').length;

  if (hasPaper && paperMeta) {
    return (
      <section className="card p-5 sm:p-6 fade-up" aria-label="読み込んだ論文">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Icon name="FileText" className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-lg sm:text-xl font-bold leading-snug break-words">
                {paperMeta.title || 'タイトル未設定'}
              </h2>
              <p className="mt-1 text-xs text-ink-soft flex flex-wrap items-center gap-x-3 gap-y-1">
                {paperMeta.authors?.length ? <span>{paperMeta.authors.slice(0, 4).join(', ')}</span> : null}
                {paperMeta.pageCount ? <span>{paperMeta.pageCount} ページ</span> : null}
                <span>{charCount.toLocaleString('ja-JP')} 文字を抽出</span>
                {paperMeta.fileName ? <span className="truncate max-w-[16rem]">{paperMeta.fileName}</span> : null}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn btn-ghost text-sm"
              onClick={() => setShowPreview((v) => !v)}
              disabled={busy}
            >
              <Icon name={showPreview ? 'EyeOff' : 'Eye'} />
              {showPreview ? '本文を隠す' : '本文を確認'}
            </button>
            <button
              type="button"
              className="btn btn-secondary text-sm"
              onClick={() => inputRef.current?.click()}
              disabled={disabled || busy || extracting}
            >
              <Icon name="Upload" />
              別のPDF
            </button>
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {localError ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
            <Icon name="AlertTriangle" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{localError}</span>
          </div>
        ) : null}

        {showPreview ? (
          <div className="mt-4">
            <label htmlFor="paper-text" className="field-label">
              抽出した本文（必要に応じて編集できます）
            </label>
            <textarea
              id="paper-text"
              className="field h-56 resize-y font-mono text-xs leading-relaxed"
              value={paperText}
              onChange={(e) => onTextChange(e.target.value)}
              disabled={busy}
              spellCheck={false}
            />
            <p className="mt-2 text-xs text-ink-soft">
              本文はブラウザ内で抽出され、台本生成時にのみ選択したAIプロバイダーへ送信されます。
            </p>
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section className="card p-5 sm:p-8" aria-label="論文の読み込み">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !extracting) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`rounded-2xl border-2 border-dashed px-5 py-10 sm:py-12 text-center transition-colors ${
          dragOver ? 'border-accent bg-accent-soft/50' : 'border-border bg-surface/60'
        }`}
      >
        {extracting ? (
          <div className="flex flex-col items-center gap-3">
            <Icon name="Loader2" className="h-8 w-8 animate-spin text-accent" />
            <p className="font-semibold">PDFを解析しています…</p>
            <p className="text-sm text-ink-soft pulse-soft">
              {extractProgress ? `${extractProgress.page} / ${extractProgress.total} ページ` : 'ページを数えています…'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              <Icon name="Upload" className="h-7 w-7" />
            </span>
            <div>
              <p className="font-serif text-xl sm:text-2xl font-bold">論文のPDFをドロップ</p>
              <p className="mt-1 text-sm text-ink-soft">
                またはファイルを選択してください。PDFはブラウザ内で解析され、サーバーには送信されません。
              </p>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => inputRef.current?.click()}
                disabled={disabled || busy}
              >
                <Icon name="FileText" />
                PDFを選択
              </button>
              <button type="button" className="btn btn-secondary" onClick={onUseSample} disabled={disabled || busy}>
                <Icon name="BookOpenText" />
                サンプル論文で試す
              </button>
            </div>
            <p className="mt-2 text-xs text-ink-soft">
              対応: テキスト抽出可能なPDF（最大60MB）。スキャン画像のみのPDFには非対応です。
            </p>
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = '';
          }}
        />
      </div>

      {localError ? (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
          <Icon name="AlertTriangle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{localError}</span>
        </div>
      ) : null}
    </section>
  );
}
