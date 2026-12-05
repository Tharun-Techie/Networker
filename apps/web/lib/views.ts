"use client";

/** Saved views + recent searches, localStorage only (single-user lenses). */

export interface SavedView {
  name: string;
  seedId: string;
  depth: number;
  rel: string[];
  nodeTypes: string[];
  confidence: string[];
  since: string;
  until: string;
  savedAt: string;
}

export interface RecentPick {
  id: string;
  name: string;
  label: string;
  at: string;
}

const VIEWS_KEY = "nw.views";
const RECENT_KEY = "nw.recent";
const MAX_RECENT = 8;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked — views are a convenience, not data */
  }
}

export function loadViews(): SavedView[] {
  const v = read<unknown>(VIEWS_KEY, []);
  return Array.isArray(v) ? (v as SavedView[]).filter((x) => x && typeof x.name === "string") : [];
}

export function saveView(view: SavedView): SavedView[] {
  const views = loadViews().filter((v) => v.name !== view.name);
  views.unshift(view);
  write(VIEWS_KEY, views);
  return views;
}

export function deleteView(name: string): SavedView[] {
  const views = loadViews().filter((v) => v.name !== name);
  write(VIEWS_KEY, views);
  return views;
}

export function loadRecents(): RecentPick[] {
  const r = read<unknown>(RECENT_KEY, []);
  return Array.isArray(r)
    ? (r as RecentPick[]).filter((x) => x && typeof x.id === "string")
    : [];
}

export function pushRecent(pick: RecentPick): RecentPick[] {
  const recents = [pick, ...loadRecents().filter((r) => r.id !== pick.id)].slice(0, MAX_RECENT);
  write(RECENT_KEY, recents);
  return recents;
}

export function clearRecents(): void {
  write(RECENT_KEY, []);
}
