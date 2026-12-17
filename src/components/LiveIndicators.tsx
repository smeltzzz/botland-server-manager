import { useEffect, useState } from 'react';
import { Clock3, RefreshCw } from 'lucide-react';
import type { ArtworkKind, FirewallStatus, Game, GameId } from '../types';
import { t, translate, localeTag } from '../i18n';
import { useGameLogs } from '../logStore';

export const gameNumbers: Record<GameId, string> = { cod4: '01', waw: '02', mw2: '03', bo1: '04', mw3: '05', bo2: '06' };
export const gameCodes: Record<GameId, string> = { cod4: 'IW3', waw: 'T4', mw2: 'IW4', bo1: 'T5', mw3: 'IW5', bo2: 'T6' };

export function gameTime(date: string) {
  return new Date(date).toLocaleTimeString(localeTag(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function artworkUrl(id: GameId, kind: ArtworkKind, version: string) {
  return `botland-art://artwork/${id}/${kind}?v=${version}`;
}

export function artworkVersion(gamePath: string, revision: number) {
  let hash = 0;
  for (const char of `${gamePath}|${revision}`) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash).toString(36);
}

export function statusLabel(game: Game, firewall?: FirewallStatus | null) {
  // Runtime state outranks installation state: a server can still be running
  // after its game folder becomes unavailable, and it must keep its Stop control.
  if (game.status === 'running') return t('Running');
  if (game.status === 'starting') return t('Starting');
  if (game.status === 'restarting') return t('Restarting');
  if (game.status === 'stopping') return t('Stopping');
  if (!game.installed) return t('Not detected');
  if (game.engineBusy) return t('Updating engine');
  return game.blockers.length
    ? t('Needs setup')
    : game.id === 'bo1' && (firewall?.state !== 'any' || firewall.managed !== true)
      ? t('Check public firewall')
      : t('Ready to launch');
}

export function StateChip({ game, firewall }: { game: Game; firewall?: FirewallStatus | null }) {
  const state = game.status === 'running'
    ? 'online'
    : (game.status === 'restarting' || game.status === 'starting' || game.status === 'stopping')
      ? 'attention'
      : !game.installed
        ? 'unavailable'
        : game.engineBusy || game.blockers.length || (game.id === 'bo1' && (firewall?.state !== 'any' || firewall.managed !== true))
          ? 'attention'
          : 'ready';
  return <span className={`state-chip ${state}`}><span className="state-dot" aria-hidden="true" />{statusLabel(game, firewall)}</span>;
}

const busyTexts: Record<string, string> = {
  'fw-apply': 'Waiting for the firewall change', 'fw-remove': 'Waiting for the firewall change',
  rotation: 'Saving launch options', visibility: 'Saving visibility', refresh: 'Refreshing status',
  rescan: 'Scanning installations', 'rescan-orphans': 'Scanning processes', folder: 'Choosing a game folder',
  plutonium: 'Updating Plutonium', 'check-updates': 'Checking for updates', 'update-checks': 'Saving the update setting',
  'auto-restart': 'Saving automatic restart', artwork: 'Updating artwork', 'key-save': 'Saving the server key',
  'key-reset': 'Resetting key storage', 'key-remove': 'Removing the server key', starter: 'Creating the server config',
  'copy-diagnostics': 'Copying diagnostics', 'copy-address': 'Copying the address', 'engine-guide': 'Opening the setup guide',
  'key-page': 'Opening the key page', open: 'Opening the config', 'bot-channel': 'Saving the release channel',
  'bulk-start': 'Starting ready servers', 'bulk-stop': 'Stopping running servers',
  'tray-setting': 'Saving tray setting', 'notify-setting': 'Saving notification setting', releases: 'Opening releases page',
};

export function busyText(label: string): string {
  if (label.startsWith('start-')) return 'Starting a server';
  if (label.startsWith('restart-')) return 'Restarting a server';
  if (label.startsWith('engine-')) return 'Installing or updating engine files';
  if (label.startsWith('bot-') && label !== 'bot-channel') return 'Changing Bot Warfare files';
  return busyTexts[label] || 'Working';
}

// Owns its elapsed-time timer so the 1 s tick re-renders only this chip.
export function BusyIndicator({ label }: { label: string }) {
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.round((now - since) / 1000);
  // The elapsed seconds tick every second. They stay visible but outside the
  // live region's accessible text, otherwise a screen reader would announce the
  // whole status again on every tick.
  return (
    <span className="busy-indicator" role="status">
      <RefreshCw size={13} className="busy-spin" aria-hidden="true" />
      {' '}
      <span>{translate(busyText(label))}…</span>
      {seconds > 0 && <span aria-hidden="true"> {seconds}s</span>}
    </span>
  );
}

function formatDuration(totalSeconds: number) {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rem)}` : `${pad(minutes)}:${pad(rem)}`;
}

// Isolated 1 s uptime clock so ticking never re-renders cards or the detail hero.
export function UptimeClock({ startedAt }: { startedAt: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  if (!startedAt) return null;
  const startMs = Date.parse(startedAt);
  if (Number.isNaN(startMs)) return null;
  return <span className="uptime-pill"><Clock3 size={13} aria-hidden="true" /> {t('Up')} {formatDuration((now - startMs) / 1000)}</span>;
}

// Reads the log store, not the snapshot: snapshots no longer carry log lines.
export function RecentActivity({ id }: { id: GameId }) {
  const logs = useGameLogs(id);
  return logs.length
    ? <>
      {logs.slice(-3).reverse().map((line, index) => (
        <div className="activity-line" key={`${line.at}|${line.source || ''}|${index}`}>
          <span className={line.level === 'error' ? 'activity-error' : ''} aria-hidden="true" />
          <p>{line.level === 'error' && <strong className="activity-error-token">{t('ERROR')}</strong>} {line.message}</p>
          <time>{gameTime(line.at)}</time>
        </div>
      ))}
    </>
    : <div className="activity-empty"><Clock3 size={19} aria-hidden="true" /> {t('No activity yet. Start the server to see its output.')}</div>;
}
