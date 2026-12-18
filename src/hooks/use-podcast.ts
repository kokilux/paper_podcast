'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, Episode, PaperMeta, PodcastScript } from '@/lib/types';
import { DEFAULT_SETTINGS, PROVIDER_PRESETS, hasUsableApiKey } from '@/lib/defaults';
import { ApiClientError, durationOfWav, requestScript, requestSpeech } from '@/lib/api-client';
import { generateDemoScript } from '@/lib/demo-script';
import { normalizePaperText, cleanForSpeech, estimateDurationSec, guessTitle } from '@/lib/text';
import { SAMPLE_PAPER_META, SAMPLE_PAPER_TEXT } from '@/lib/sample';
import { deleteEpisode, listEpisodes, loadSettings, newId, putEpisode, saveSettings } from '@/lib/storage';

export type GenerationStage =
  | 'idle'
  | 'extracting'
  | 'script'
  | 'speech'
  | 'saving'
  | 'done'
  | 'error';

export interface GenerationProgress {
  stage: GenerationStage;
  message: string;
  /** 0..1 */
  ratio: number;
  /** この工程が始まってからの経過秒数（UIの経過時間表示用） */
  elapsedSec?: number;
  /** ストリーミング受信した文字数（台本生成時） */
  streamChars?: number;
}

export interface UsePodcast {
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  resetSettings: () => void;
  episodes: Episode[];
  episode: Episode | null;
  selectEpisode: (id: string | null) => Promise<void>;
  removeEpisode: (id: string) => Promise<void>;
  progress: GenerationProgress;
  error: string | null;
  setError: (message: string | null) => void;
  busy: boolean;
  /** PDFから抽出したテキスト（確認・手動編集用） */
  paperText: string;
  paperMeta: PaperMeta | null;
  setPaperText: (text: string) => void;
  setPaperMeta: (meta: PaperMeta | null) => void;
  /** 抽出結果をセットする */
  applyExtractedPaper: (text: string, meta: PaperMeta) => void;
  useSamplePaper: () => void;
  /** 解析済みの論文テキストからエピソードを生成する */
  generatePodcast: (options?: { forceDemo?: boolean; baseText?: string; baseMeta?: PaperMeta }) => Promise<void>;
  cancel: () => void;
  // 再生状態（音声URLは Episode の audio blob から生成）
  audioUrl: string | null;
  /** 現在の episode を削除して初期状態に戻す */
  resetWorkspace: () => void;
}

const IDLE_PROGRESS: GenerationProgress = { stage: 'idle', message: '', ratio: 0 };

export function usePodcast(): UsePodcast {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [episode, setEpisode] = useState<Episode | null>(null);
  const [progress, setProgress] = useState<GenerationProgress>(IDLE_PROGRESS);
  const stageStartedAtRef = useRef<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [paperText, setPaperText] = useState('');
  const [paperMeta, setPaperMeta] = useState<PaperMeta | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;

  // 設定・履歴の読み込み
  useEffect(() => {
    setSettings(loadSettings());
    setSettingsLoaded(true);
    void listEpisodes().then(setEpisodes);
  }, []);

  // 設定の保存（初回ロード後）
  useEffect(() => {
    if (!settingsLoaded) return;
    saveSettings(settings);
    settingsRef.current = settings;
  }, [settings, settingsLoaded]);

  // 音声URLの生成・破棄
  useEffect(() => {
    if (!episode?.audio) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(episode.audio);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [episode]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const applyExtractedPaper = useCallback((text: string, meta: PaperMeta) => {
    const normalized = normalizePaperText(text, { stripReferences: true });
    setPaperText(normalized);
    setPaperMeta({
      ...meta,
      title: meta.title || guessTitle(normalized, meta.fileName),
    });
    setProgress(IDLE_PROGRESS);
    setError(null);
  }, []);

  const useSamplePaper = useCallback(() => {
    const normalized = normalizePaperText(SAMPLE_PAPER_TEXT, { stripReferences: true });
    setPaperText(normalized);
    setPaperMeta({
      ...SAMPLE_PAPER_META,
      charCount: normalized.length,
    });
    setProgress(IDLE_PROGRESS);
    setError(null);
  }, []);

  const selectEpisode = useCallback(async (id: string | null) => {
    if (!id) {
      setEpisode(null);
      return;
    }
    const found = episodes.find((ep) => ep.id === id);
    if (found) {
      setEpisode(found);
      setProgress({ stage: 'done', message: '', ratio: 1 });
      setError(null);
    }
  }, [episodes]);

  const removeEpisode = useCallback(async (id: string) => {
    await deleteEpisode(id).catch(() => {});
    setEpisodes((prev) => prev.filter((ep) => ep.id !== id));
    setEpisode((prev) => (prev?.id === id ? null : prev));
  }, []);

  const resetWorkspace = useCallback(() => {
    setEpisode(null);
    setPaperText('');
    setPaperMeta(null);
    setProgress(IDLE_PROGRESS);
    setError(null);
  }, []);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setProgress(IDLE_PROGRESS);
  }, []);

  const generatePodcast = useCallback(
    async (options: { forceDemo?: boolean; baseText?: string; baseMeta?: PaperMeta } = {}) => {
      const text = options.baseText ?? paperText;
      const meta = options.baseMeta ?? paperMeta;

      if (!text.trim() || !meta) {
        setError('先に論文PDFを読み込むか、サンプル論文を選択してください。');
        return;
      }
      if (text.replace(/\s+/g, '').length < 200) {
        setError('論文本文が短すぎます。テキスト抽出できるPDFを選択してください。');
        return;
      }

      const current = settingsRef.current;
      const preset = PROVIDER_PRESETS[current.provider];
      const canUseAi = current.mode !== 'demo' && !options.forceDemo && hasUsableApiKey(current);

      const controller = new AbortController();
      abortRef.current = controller;
      setError(null);

      try {
        // ---- 1) 台本生成 ----
        setProgress({ stage: 'script', message: canUseAi ? 'AIが台本を作成しています…' : '簡易モードで台本を作成しています…', ratio: 0.15 });

        let script: PodcastScript;
        let mode: 'ai' | 'demo' = 'demo';
        let usedProvider = preset.label;
        let usedModel = 'demo';

        if (canUseAi) {
          try {
            const result = await requestScript(
              {
                text,
                meta: {
                  title: meta.title,
                  fileName: meta.fileName,
                  pageCount: meta.pageCount,
                  charCount: meta.charCount,
                  authors: meta.authors,
                },
                provider: current.provider,
                apiKey: current.provider === 'custom' ? current.llmApiKey : current.apiKey,
                model: current.llmModel || preset.llmModel,
                baseUrl: current.provider === 'custom' ? current.llmBaseUrl : undefined,
                style: current.style,
                length: current.length,
              },
              controller.signal,
              {
                onDelta: (chars) => {
                  setProgress({
                    stage: 'script',
                    message: `AIが台本を受信しています…（${chars.toLocaleString()}文字）`,
                    ratio: Math.min(0.45, 0.15 + (chars / 8000) * 0.3),
                  });
                },
                onNotice: (message) => {
                  setProgress({ stage: 'script', message, ratio: 0.2 });
                },
              },
            );
            script = result.script;
            mode = 'ai';
            usedModel = result.model || current.llmModel;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            // AI が失敗したら簡易モードにフォールバックし、理由を表示
            const detail = err instanceof Error ? err.message : '台本生成に失敗しました。';
            setError(`AIでの台本生成に失敗したため、簡易モードで作成しました。（${detail}）`);
            script = generateDemoScript(text, meta, { style: current.style, length: current.length });
            mode = 'demo';
            usedProvider = '簡易モード';
            usedModel = 'demo';
          }
        } else {
          if (current.mode !== 'demo' && !options.forceDemo) {
            setError('APIキーが未設定のため、簡易モードで台本を作成します。設定画面でキーを入力するとAI解説が使えます。');
          }
          script = generateDemoScript(text, meta, { style: current.style, length: current.length });
        }

        // ---- 2) 音声合成 ----
        let audioBlob: Blob | undefined;
        let audioMime: string | undefined;
        let durationSec: number | undefined;
        let voices: Episode['voices'];

        const desiredTts = mode === 'ai' ? preset.ttsProvider : 'browser';
        const ttsKey = current.provider === 'custom' ? current.ttsApiKey : current.apiKey;
        const ttsBaseUrl = current.provider === 'custom' ? current.ttsBaseUrl : undefined;
        const ttsConfigured = Boolean(ttsKey.trim() || (current.provider === 'custom' && ttsBaseUrl?.trim()));
        const ttsProvider = desiredTts !== 'browser' && ttsConfigured ? desiredTts : 'browser';

        if (desiredTts !== 'browser' && !ttsConfigured) {
          setError('音声合成の設定が未完了のため、端末の読み上げで再生します。設定画面でAPIキーを確認してください。');
        }

        if (ttsProvider === 'browser') {
          // ブラウザ読み上げのみ（音声ファイルは保存しない）
          setProgress({ stage: 'speech', message: '音声ファイルは生成せず、端末の読み上げで再生します。', ratio: 0.8 });
        } else {
          setProgress({ stage: 'speech', message: '日本語の音声を合成しています…', ratio: 0.5 });
          try {
            const generated = await requestSpeech({
              turns: script.turns,
              provider: ttsProvider,
              apiKey: ttsKey,
              model: current.ttsModel || preset.ttsModel,
              baseUrl: ttsBaseUrl,
              voiceHost: current.voiceHost,
              voiceExpert: current.voiceExpert,
              instructions: current.instructions,
              signal: controller.signal,
              onProgress: (done, total) => {
                setProgress({
                  stage: 'speech',
                  message: `日本語の音声を合成しています…（${done}/${total}）`,
                  ratio: 0.5 + 0.4 * (total > 0 ? done / total : 0),
                });
              },
              onMessage: (message) => {
                setProgress({ stage: 'speech', message, ratio: 0.5 });
              },
            });
            audioBlob = generated.blob;
            audioMime = generated.mime;
            voices = { host: current.voiceHost, expert: current.voiceExpert };
            if (generated.mime === 'audio/wav') {
              const bytes = new Uint8Array(await generated.blob.arrayBuffer());
              durationSec = durationOfWav(bytes);
            }
          } catch (ttsError) {
            if (ttsError instanceof DOMException && ttsError.name === 'AbortError') throw ttsError;
            // 音声合成が上限・エラーで失敗しても、台本は完成しているのでブラウザ読み上げで再生できるようにする
            const detail = ttsError instanceof Error ? ttsError.message : '音声合成に失敗しました。';
            setError(`音声ファイルの合成に失敗したため、台本を端末の読み上げで再生します。（${detail}）`);
            audioBlob = undefined;
            audioMime = undefined;
            voices = undefined;
          }
        }

        if (!durationSec) {
          durationSec = script.turns.reduce((sum, turn) => sum + estimateDurationSec(cleanForSpeech(turn.text)), 0);
        }

        // ---- 3) 保存 ----
        setProgress({ stage: 'saving', message: 'エピソードを保存しています…', ratio: 0.95 });

        const now = Date.now();
        const newEpisode: Episode = {
          id: newId(),
          createdAt: now,
          updatedAt: now,
          title: script.title || meta.title || '論文ポッドキャスト',
          authors: meta.authors ?? [],
          sourceName: meta.fileName ?? meta.title,
          pageCount: meta.pageCount ?? 0,
          mode,
          provider: usedProvider,
          model: usedModel,
          style: current.style,
          length: current.length,
          script,
          audio: audioBlob,
          audioMime,
          durationSec,
          voices,
        };

        try {
          await putEpisode(newEpisode);
          setEpisodes((prev) => [newEpisode, ...prev.filter((ep) => ep.id !== newEpisode.id)]);
        } catch {
          // 保存容量不足（音声が大きすぎる場合など）でも再生自体はできるようにする
          setError('エピソードの保存に失敗しました（容量不足の可能性があります）。この画面では再生できます。');
        }

        setEpisode(newEpisode);
        setProgress({ stage: 'done', message: '完成しました。', ratio: 1 });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setProgress(IDLE_PROGRESS);
          return;
        }
        const message =
          err instanceof ApiClientError
            ? err.message
            : err instanceof Error
              ? err.message
              : '生成中に予期しないエラーが発生しました。';
        setError(message);
        setProgress({ stage: 'error', message, ratio: 0 });
      } finally {
        abortRef.current = null;
      }
    },
    [paperText, paperMeta],
  );

  const busy = progress.stage === 'script' || progress.stage === 'speech' || progress.stage === 'extracting' || progress.stage === 'saving';

  // 経過時間を1秒ごとに更新（busy の間だけ）
  const [elapsedSec, setElapsedSec] = useState(0);
  useEffect(() => {
    if (!busy) {
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setElapsedSec(0);
    const timer = setInterval(() => setElapsedSec(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  return {
    settings,
    updateSettings,
    resetSettings,
    episodes,
    episode,
    selectEpisode,
    removeEpisode,
    progress: busy ? { ...progress, elapsedSec } : progress,
    error,
    setError,
    busy,
    paperText,
    paperMeta,
    setPaperText,
    setPaperMeta,
    applyExtractedPaper,
    useSamplePaper,
    generatePodcast,
    cancel,
    audioUrl,
    resetWorkspace,
  };
}
