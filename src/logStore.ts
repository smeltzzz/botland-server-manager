import { useSyncExternalStore } from 'react';
import type { GameId, LogEntry } from './types';

// Live console lines live outside React state so an 80 ms log flush only
// re-renders the console that shows them, not the whole App tree. Snapshots
// no longer carry logs; each game is seeded from getLogs (startup, game open,
// session start) and then extended by live log events.
export const LOG_LIMIT = 500;
const LIMIT = LOG_LIMIT;
const empty: LogEntry[] = [];
const lines = new Map<GameId, LogEntry[]>();
const listeners = new Set<() => void>();

function notify() { for (const listener of listeners) listener(); }

export function clearGameLogs(id: GameId) {
  lines.set(id, empty);
  notify();
}

// getLogs already includes every line emitted before it resolved; live lines
// queued after that are de-duplicated by appendLogs' overlap check.
export function seedGameLogs(id: GameId, entries: LogEntry[]) {
  lines.set(id, entries.slice(-LIMIT));
  notify();
}

const requests = new Map<GameId, number>();
const revisions = new Map<GameId, number>();
const recentAppends = new Map<GameId, { revision: number; entry: LogEntry }[]>();
export async function loadGameLogs(id: GameId) {
  const request = (requests.get(id) || 0) + 1;
  requests.set(id, request);
  const revision = revisions.get(id) || 0;
  try {
    const entries = await window.manager.getLogs(id);
    // An older request finishing late must not replace a newer seed. Preserve
    // live events received after this request began: the main process may have
    // captured its history before those events reached the renderer.
    if (requests.get(id) === request && Array.isArray(entries)) {
      const history = entries.slice(-LIMIT);
      const live = (recentAppends.get(id) || []).filter(item => item.revision > revision).map(item => item.entry);
      const count = overlap(history, live);
      seedGameLogs(id, [...history, ...live.slice(count)]);
    }
  } catch { /* The console keeps what it already has. */ }
}

function same(a: LogEntry, b: LogEntry) { return a.at === b.at && a.message === b.message && a.source === b.source; }

// Longest k where the last k stored lines equal the first k incoming lines.
function overlap(current: LogEntry[], entries: LogEntry[]) {
  for (let k = Math.min(current.length, entries.length); k > 0; k--) {
    let match = true;
    for (let i = 0; i < k && match; i++) match = same(current[current.length - k + i], entries[i]);
    if (match) return k;
  }
  return 0;
}

export function appendLogs(batch: Partial<Record<GameId, LogEntry[]>>) {
  let changed = false;
  for (const [id, entries] of Object.entries(batch) as [GameId, LogEntry[] | undefined][]) {
    if (!entries?.length) continue;
    const current = lines.get(id) || empty;
    // A snapshot that arrived while this batch was queued may already hold its
    // first lines; skip that overlap so a line is never shown twice.
    const fresh = entries.slice(overlap(current, entries));
    if (!fresh.length) continue;
    const appended = recentAppends.get(id) || [];
    let revision = revisions.get(id) || 0;
    for (const entry of fresh) appended.push({ revision: ++revision, entry });
    revisions.set(id, revision);
    recentAppends.set(id, appended.slice(-LIMIT));
    lines.set(id, [...current, ...fresh].slice(-LIMIT));
    changed = true;
  }
  if (changed) notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useGameLogs(id: GameId): LogEntry[] {
  return useSyncExternalStore(subscribe, () => lines.get(id) || empty);
}
