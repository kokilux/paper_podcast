'use client';

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AppSettings, Episode } from './types';
import { DEFAULT_SETTINGS } from './defaults';

const SETTINGS_KEY = 'paper-podcast-settings-v1';
const DB_NAME = 'paper-podcast';
const DB_VERSION = 1;
const EPISODES_STORE = 'episodes';

interface PaperPodcastDB extends DBSchema {
  episodes: {
    key: string;
    value: Episode;
    indexes: { 'by-createdAt': number };
  };
}

let dbPromise: Promise<IDBPDatabase<PaperPodcastDB>> | null = null;

function getDb(): Promise<IDBPDatabase<PaperPodcastDB>> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB は利用できません。'));
  }
  if (!dbPromise) {
    dbPromise = openDB<PaperPodcastDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const store = db.createObjectStore(EPISODES_STORE, { keyPath: 'id' });
        store.createIndex('by-createdAt', 'createdAt');
      },
    });
  }
  return dbPromise;
}

// ---------------------------------------------------------------------------
// 設定（localStorage）
// ---------------------------------------------------------------------------

export function loadSettings(): AppSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return sanitizeSettings({ ...DEFAULT_SETTINGS, ...parsed });
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  if (typeof window === 'undefined') return;
  try {
    // 「キーを保存しない」が選ばれている場合は API キー類を永続化しない
    const toSave: AppSettings = settings.rememberKeys
      ? settings
      : { ...settings, apiKey: '', llmApiKey: '', ttsApiKey: '' };
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(toSave));
  } catch {
    // ストレージ容量不足などは無視（設定は session 中はメモリ上に残る）
  }
}

function sanitizeSettings(s: AppSettings): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    mode: s.mode === 'demo' ? 'demo' : 'auto',
    provider: s.provider === 'openai' || s.provider === 'custom' ? s.provider : 'gemini',
    style: s.style === 'solo' ? 'solo' : 'conversation',
    length: s.length === 'short' || s.length === 'deep' ? s.length : 'standard',
    rememberKeys: s.rememberKeys !== false,
  };
}

// ---------------------------------------------------------------------------
// エピソード履歴（IndexedDB）
// ---------------------------------------------------------------------------

export async function listEpisodes(): Promise<Episode[]> {
  try {
    const db = await getDb();
    const all = await db.getAllFromIndex(EPISODES_STORE, 'by-createdAt');
    return all.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function getEpisode(id: string): Promise<Episode | undefined> {
  try {
    const db = await getDb();
    return await db.get(EPISODES_STORE, id);
  } catch {
    return undefined;
  }
}

export async function putEpisode(episode: Episode): Promise<void> {
  const db = await getDb();
  await db.put(EPISODES_STORE, episode);
}

export async function deleteEpisode(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(EPISODES_STORE, id);
}

export async function clearEpisodes(): Promise<void> {
  const db = await getDb();
  await db.clear(EPISODES_STORE);
}

/** 新しい ID を生成する。crypto.randomUUID が無い環境向けにフォールバックあり。 */
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
