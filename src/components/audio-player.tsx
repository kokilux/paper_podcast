'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Episode } from '@/lib/types';
import { formatDuration } from '@/lib/text';
import { Icon } from './icons';

interface AudioPlayerProps {
  episode: Episode;
  audioUrl: string | null;
}

export function AudioPlayer({ episode, audioUrl }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(episode.durationSec ?? 0);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(episode.durationSec ?? 0);
  }, [episode.id, episode.durationSec]);

  const downloadName = useMemo(() => {
    const raw = (episode.script.title || episode.title || 'papercast').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    const ext = episode.audioMime === 'audio/mpeg' ? 'mp3' : episode.audioMime === 'audio/ogg' ? 'ogg' : 'wav';
    return `${raw}.${ext}`;
  }, [episode]);

  // ---- 音声ファイルがある場合 ----
  if (audioUrl && episode.audio) {
    const togglePlay = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (audio.paused) {
        void audio.play().catch(() => setPlaying(false));
      } else {
        audio.pause();
      }
    };

    const seek = (value: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.currentTime = value;
      setCurrentTime(value);
    };

    const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

    return (
      <section className="card p-5 sm:p-6" aria-label="音声プレーヤー">
        <div className="flex items-start gap-4">
          <button
            type="button"
            onClick={togglePlay}
            className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-orange-600 to-amber-500 text-white shadow-lg shadow-orange-600/25 transition hover:brightness-105"
            aria-label={playing ? '一時停止' : '再生'}
          >
            <Icon name={playing ? 'Pause' : 'Play'} className="h-6 w-6" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs text-ink-soft">
              <span className="pill pill-accent">
                <Icon name="Headphones" className="h-3.5 w-3.5" />
                ポッドキャスト
              </span>
              <span className="inline-flex items-center gap-1">
                <Icon name="Clock" className="h-3.5 w-3.5" />
                {formatDuration(duration)}
              </span>
            </div>
            <h2 className="mt-1.5 font-serif text-lg sm:text-xl font-bold leading-snug break-words">
              {episode.script.title || episode.title}
            </h2>
            <div className="mt-3 flex items-center gap-3">
              <span className="w-10 shrink-0 text-right font-mono text-xs text-ink-soft">{formatDuration(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, duration)}
                step={0.1}
                value={Math.min(currentTime, duration || 0)}
                onChange={(e) => seek(Number(e.target.value))}
                aria-label="再生位置"
                className="h-2 w-full cursor-pointer accent-[var(--accent)]"
                style={{
                  background: `linear-gradient(to right, var(--accent) ${progressPercent}%, var(--border) ${progressPercent}%)`,
                  borderRadius: 999,
                  appearance: 'none',
                }}
              />
              <span className="w-10 shrink-0 font-mono text-xs text-ink-soft">{formatDuration(duration)}</span>
            </div>
          </div>
        </div>

        <audio
          ref={audioRef}
          src={audioUrl}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          className="hidden"
        />

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <a
            href={audioUrl}
            download={downloadName}
            className="btn btn-secondary text-sm"
            aria-label="音声をダウンロード"
          >
            <Icon name="Download" />
            音声を保存
          </a>
          {episode.voices ? (
            <span className="pill pill-muted">
              <Icon name="Mic" className="h-3.5 w-3.5" />
              声: {episode.voices.host} / {episode.voices.expert}
            </span>
          ) : null}
          <span className="pill pill-muted">
            <Icon name="Sparkles" className="h-3.5 w-3.5" />
            {episode.mode === 'ai' ? `${episode.provider} · ${episode.model}` : '簡易モード'}
          </span>
        </div>
      </section>
    );
  }

  // ---- ブラウザ読み上げ（簡易モード）----
  return <BrowserSpeechPlayer episode={episode} />;
}

function BrowserSpeechPlayer({ episode }: { episode: Episode }) {
  const [supported, setSupported] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [index, setIndex] = useState(0);
  const [rate, setRate] = useState(1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoiceURI] = useState('');
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = true;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    setPlaying(false);
    setIndex(0);
  }, [episode.id]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSupported(false);
      return;
    }
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('ja'));
      setVoices(list);
      setVoiceURI((prev) => prev || list[0]?.voiceURI || '');
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      cancelledRef.current = true;
      window.speechSynthesis.cancel();
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, []);

  const speakFrom = (startIndex: number) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    cancelledRef.current = false;
    setPlaying(true);
    const turns = episode.script.turns;

    const speakTurn = (i: number) => {
      if (cancelledRef.current || i >= turns.length) {
        setPlaying(false);
        if (i >= turns.length) setIndex(0);
        return;
      }
      setIndex(i);
      const turn = turns[i];
      const utterance = new SpeechSynthesisUtterance(turn.text);
      utterance.lang = 'ja-JP';
      utterance.rate = rate;
      const selected = voices.find((v) => v.voiceURI === voiceURI) ?? voices[0];
      if (selected) utterance.voice = selected;
      utterance.onend = () => {
        if (!cancelledRef.current) speakTurn(i + 1);
      };
      utterance.onerror = () => {
        if (!cancelledRef.current) {
          setPlaying(false);
        }
      };
      window.speechSynthesis.speak(utterance);
    };
    speakTurn(startIndex);
  };

  const toggle = () => {
    if (playing) {
      cancelledRef.current = true;
      window.speechSynthesis.cancel();
      setPlaying(false);
    } else {
      speakFrom(index);
    }
  };

  if (!supported) {
    return (
      <section className="card p-5 sm:p-6" aria-label="音声プレーヤー">
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <Icon name="AlertTriangle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            このブラウザは音声読み上げ（Web Speech API）に対応していません。APIキーを設定して音声ファイルを生成するか、Chrome・Edge・Safari でお試しください。
          </span>
        </div>
      </section>
    );
  }

  return (
    <section className="card p-5 sm:p-6" aria-label="ブラウザ読み上げ">
      <div className="flex items-start gap-4">
        <button
          type="button"
          onClick={toggle}
          className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-orange-600 to-amber-500 text-white shadow-lg shadow-orange-600/25 transition hover:brightness-105"
          aria-label={playing ? '一時停止' : '読み上げを再生'}
        >
          <Icon name={playing ? 'Pause' : 'Play'} className="h-6 w-6" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            <span className="pill pill-accent">
              <Icon name="Volume2" className="h-3.5 w-3.5" />
              端末の読み上げ
            </span>
            <span className="pill pill-muted">
              発話 {Math.min(index + 1, episode.script.turns.length)} / {episode.script.turns.length}
            </span>
          </div>
          <h2 className="mt-1.5 font-serif text-lg sm:text-xl font-bold leading-snug break-words">
            {episode.script.title || episode.title}
          </h2>
          <p className="mt-2 text-xs text-ink-soft leading-relaxed">
            簡易モードでは音声ファイルは生成されません。ここでは端末の音声合成機能で台本を読み上げます。
            APIキーを設定すると、自然な日本語音声の音声ファイルを作成・保存できます。
          </p>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-ink-soft">
          読み上げ速度: {rate.toFixed(1)}x
          <input
            type="range"
            min={0.5}
            max={1.6}
            step={0.1}
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
            className="mt-1 w-full accent-[var(--accent)]"
          />
        </label>
        <label className="text-xs text-ink-soft">
          音声
          <select
            className="field mt-1 text-sm"
            value={voiceURI}
            onChange={(e) => setVoiceURI(e.target.value)}
            disabled={voices.length === 0}
          >
            {voices.length === 0 ? <option value="">日本語の音声が見つかりません</option> : null}
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name} ({v.lang})
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="mt-3 text-xs text-ink-soft">
        再生位置: 発話 {Math.min(index + 1, episode.script.turns.length)} / {episode.script.turns.length}
      </p>
    </section>
  );
}
