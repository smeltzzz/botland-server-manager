import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Info, Search, Send, Terminal, Trash2 } from 'lucide-react';
import type { Game, LogEntry } from '../types';
import { t, tp } from '../i18n';
import { clearGameLogs, useGameLogs } from '../logStore';
import { gameTime } from './LiveIndicators';

type ConsoleFilter = 'all' | 'error' | 'manager' | 'server';

// Stable keys for a sliding window of log lines: an index key would change for
// every line each time the oldest line drops off, re-rendering the whole list.
function logKeys(lines: LogEntry[]) {
  const seen = new Map<string, number>();
  return lines.map(line => {
    const base = `${line.at}|${line.source || ''}|${line.message}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return `${base}#${count}`;
  });
}

function sameLine(a: LogEntry, b: LogEntry) {
  return a.at === b.at && a.message === b.message && a.source === b.source;
}

// How many lines at the end of `next` arrived after `last` (a sliding window).
function countAdded(next: LogEntry[], last: LogEntry | undefined) {
  if (!last) return next.length;
  for (let index = next.length - 1; index >= 0; index--) if (sameLine(next[index], last)) return next.length - 1 - index;
  return next.length;
}

function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': Error: /, '');
}

const ANNOUNCE_INTERVAL = 5000;

export const ConsolePanel = memo(function ConsolePanel({ game }: { game: Game }) {
  const logs = useGameLogs(game.id);
  const [paused, setPaused] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ConsoleFilter>('all');
  const [copied, setCopied] = useState(false);
  const [commandDraft, setCommandDraft] = useState('');
  const [commandBusy, setCommandBusy] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  // Screen readers get a throttled summary instead of every line.
  const [announcement, setAnnouncement] = useState('');
  const pausedLines = useRef<LogEntry[]>([]);
  const scroller = useRef<HTMLDivElement | null>(null);
  const follow = useRef(true);
  // Mirrors follow.current so Jump to latest re-enables when the user scrolls up.
  const [following, setFollowing] = useState(true);
  const lastSeen = useRef<LogEntry | undefined>(undefined);
  const pendingAnnounce = useRef(0);
  const announceTimer = useRef<number | null>(null);
  const lastAnnounce = useRef(0);
  const lines = paused ? pausedLines.current : logs;
  const term = query.trim().toLowerCase();
  const visible = useMemo(() => {
    let items = lines;
    if (filter === 'error') items = items.filter(line => line.level === 'error' || line.source === 'stderr');
    else if (filter === 'manager') items = items.filter(line => (line.source || 'manager') === 'manager');
    else if (filter === 'server') items = items.filter(line => (line.source || 'manager') !== 'manager');
    if (term) items = items.filter(line => line.message.toLowerCase().includes(term) || (line.source || 'manager').toLowerCase().includes(term));
    return items;
  }, [lines, filter, term]);
  const keys = useMemo(() => logKeys(visible), [visible]);
  const newLines = paused ? countAdded(logs, pausedLines.current[pausedLines.current.length - 1]) : 0;

  // Keep the console on the newest output unless the user scrolled up or paused.
  useEffect(() => {
    const element = scroller.current;
    if (element && follow.current && !paused && !term && filter === 'all') element.scrollTop = element.scrollHeight;
  }, [logs, paused, term, filter]);

  useEffect(() => {
    const previous = lastSeen.current;
    lastSeen.current = logs[logs.length - 1];
    if (!previous || paused) return;
    const added = countAdded(logs, previous);
    if (!added) return;
    pendingAnnounce.current += added;
    if (announceTimer.current !== null) return;
    const wait = Math.max(0, ANNOUNCE_INTERVAL - (Date.now() - lastAnnounce.current));
    announceTimer.current = window.setTimeout(() => {
      announceTimer.current = null;
      lastAnnounce.current = Date.now();
      const count = pendingAnnounce.current;
      pendingAnnounce.current = 0;
      if (count) setAnnouncement(tp('{count} new line of server output.', '{count} new lines of server output.', count, { count }));
    }, wait);
  }, [logs, paused]);

  const clearAnnouncer = () => {
    if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    announceTimer.current = null;
    pendingAnnounce.current = 0;
  };
  useEffect(() => clearAnnouncer, []);
  useEffect(() => {
    setPaused(false); setQuery(''); setFilter('all'); setCopied(false); setAnnouncement('');
    setCommandDraft(''); setCommandError(null);
    clearAnnouncer(); lastSeen.current = undefined; follow.current = true; setFollowing(true);
  }, [game.id]);

  const togglePause = () => {
    if (!paused) { pausedLines.current = [...logs]; clearAnnouncer(); }
    setAnnouncement(paused ? t('Live output resumed.') : t('Output paused. New lines are buffered.'));
    setPaused(!paused);
    follow.current = true;
    setFollowing(true);
  };
  const jumpToLatest = () => {
    follow.current = true;
    setFollowing(true);
    if (paused) setAnnouncement(t('Live output resumed.'));
    setPaused(false);
    setQuery('');
    setFilter('all');
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  };
  const copyVisible = async () => {
    const text = visible.map(line => `${gameTime(line.at)} ${line.source || 'manager'} ${line.message}`).join('\n');
    // The main process refuses more than 200,000 characters; say so instead of a generic failure.
    if (text.length > 200_000) { setCopied(false); setAnnouncement(t('Visible output is too large to copy. Filter it to fewer lines and try again.')); return; }
    // A false or rejected result must never claim success.
    let ok = false;
    try { ok = (await window.manager.copyText(text)) === true; } catch { ok = false; }
    setCopied(ok);
    setAnnouncement(ok ? t('Visible output copied.') : t('Could not copy output to the clipboard. Try again.'));
    if (ok) window.setTimeout(() => setCopied(false), 1500);
  };
  const clearView = () => {
    pausedLines.current = [];
    clearGameLogs(game.id);
    setAnnouncement(t('Console view cleared. Saved session logs on disk were not modified.'));
  };
  const openLogs = async () => {
    try {
      const opened = await window.manager.openLogs();
      setAnnouncement(opened ? t('Session log folder opened.') : document.documentElement.dataset.demo === 'true' ? t('Browser preview cannot open the local session-log folder.') : t('Could not open the session-log folder. Try again.'));
    } catch { setAnnouncement(t('Could not open the session-log folder. Try again.')); }
  };
  const sendCommand = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || commandBusy || game.id !== 'cod4' || game.status !== 'running') return;
    setCommandBusy(true);
    setCommandError(null);
    try {
      await window.manager.sendConsoleCommand('cod4', trimmed);
      setCommandDraft('');
      setAnnouncement(t('Console command sent.'));
    } catch (error) {
      setCommandError(errorText(error));
    } finally {
      setCommandBusy(false);
    }
  };

  const liveStatusText = game.status === 'running' ? t('LIVE') : game.status === 'starting' ? t('STARTING') : game.status === 'stopping' ? t('STOPPING') : game.status === 'restarting' ? t('RESTARTING') : t('IDLE');

  return (
    <section className="panel console-panel" role="tabpanel" id="panel-console" aria-labelledby="tab-console">
      <div className="panel-heading">
        <div className="panel-icon"><Terminal size={19} aria-hidden="true" /></div>
        <div>
          <span className="section-kicker">{t('LIVE FEED')}</span>
          <h2>{t('Server console')}</h2>
        </div>
        <span className="console-state">
          <span className={game.status === 'running' ? 'online' : (game.status === 'starting' || game.status === 'stopping' || game.status === 'restarting') ? 'attention' : ''} aria-hidden="true" />
          {game.status === 'running' ? `PID ${game.pid}` : game.status === 'starting' ? t('STARTING') : game.status === 'stopping' ? t('STOPPING') : game.status === 'restarting' ? t('RESTARTING') : t('OFFLINE')}
        </span>
      </div>
      <div className="console-window">
        <div className="console-toolbar">
          <span className="terminal-dots" aria-hidden="true"><i /><i /><i /></span>
          <span>{game.engine.toLowerCase().replaceAll(' ', '-')} {t('/ output')}</span>
          <span className="terminal-live"><span aria-hidden="true">● </span>{liveStatusText}</span>
        </div>
        <div className="console-actions">
          <label className="console-search">
            <Search size={14} aria-hidden="true" />
            <span className="sr-only">{t('Filter server output')}</span>
            <input type="search" placeholder={t('Filter output…')} value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <div className="console-filters" role="group" aria-label={t('Filter output by source')}>
            {([
              ['all', t('All')],
              ['error', t('Errors')],
              ['manager', t('Manager')],
              ['server', t('Server')],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" className={filter === id ? 'active' : ''} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
            ))}
          </div>
          <button className="outline-button" onClick={togglePause}>{paused ? newLines ? t('Resume ({count} new)', { count: newLines }) : t('Resume') : t('Pause')}</button>
          <button className="outline-button" onClick={jumpToLatest} disabled={!paused && !term && filter === 'all' && following}>{t('Jump to latest')}</button>
          <button className="outline-button" onClick={copyVisible} disabled={!visible.length}>{copied ? t('Copied') : t('Copy')}</button>
          <button className="outline-button" onClick={clearView} disabled={!lines.length} title={t('Clear the lines shown here without deleting saved log files')}><Trash2 size={13} aria-hidden="true" /> {t('Clear')}</button>
          <button className="outline-button" onClick={() => { void openLogs(); }}>{t('Open logs')}</button>
        </div>
        <div
          className="console-lines"
          role="log"
          aria-label={t('Server output')}
          aria-live="off"
          tabIndex={0}
          ref={scroller}
          onScroll={event => {
            const element = event.currentTarget;
            follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
            setFollowing(follow.current);
          }}
        >
          {visible.length
            ? visible.map((line: LogEntry, index) => (
              <div className={`console-line ${line.level === 'error' ? 'error' : ''}`} key={keys[index]}>
                <time>{gameTime(line.at)}</time>
                <span className={`console-source ${line.source || 'manager'}`}>{line.source || 'manager'}</span>
                {line.level === 'error' && <span className="console-level">{t('ERROR')}</span>}
                <span>{line.message || ' '}</span>
              </div>
            ))
            : (
              <div className="console-placeholder">
                <Terminal size={35} aria-hidden="true" />
                <strong>{term || filter !== 'all' ? t('No lines match.') : t('Nothing on the wire yet.')}</strong>
                <span>{term || filter !== 'all' ? t('Clear the filter to see all output.') : game.status === 'stopped' ? t('Start this server to see its output here.') : t('Waiting for the server to print its first lines…')}</span>
              </div>
            )}
        </div>
        {game.id === 'cod4' && game.status === 'running' && (
          <form className="console-input-bar" onSubmit={event => { event.preventDefault(); void sendCommand(commandDraft); }}>
            <label className="sr-only" htmlFor="cod4-console-command">{t('Send command to CoD4 server console')}</label>
            <input
              id="cod4-console-command"
              type="text"
              maxLength={256}
              spellCheck={false}
              autoComplete="off"
              disabled={commandBusy}
              value={commandDraft}
              onChange={event => { setCommandDraft(event.target.value); setCommandError(null); }}
              placeholder={t('Send Cod4R command (e.g. status, map_rotate, say Hello)…')}
            />
            <button type="button" className="outline-button" disabled={commandBusy} onClick={() => { void sendCommand('status'); }}>{t('Status')}</button>
            <button type="button" className="outline-button" disabled={commandBusy} onClick={() => { void sendCommand('map_rotate'); }}>{t('Next map')}</button>
            <button type="submit" className="button primary-button" disabled={commandBusy || !commandDraft.trim()}><Send size={13} aria-hidden="true" /> {t('Send')}</button>
          </form>
        )}
      </div>
      {commandError && <p className="field-error" role="alert">{commandError}</p>}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
      {paused && <div className="console-paused">{tp('Paused. {count} new line buffered; Resume or Jump to latest to continue.', 'Paused. {count} new lines buffered; Resume or Jump to latest to continue.', newLines, { count: newLines })}</div>}
      <div className="console-footnote">
        <Info size={16} aria-hidden="true" />{' '}
        {document.documentElement.dataset.demo === 'true'
          ? t('Browser preview: output is simulated and no log file is written.')
          : t('Recent output is shown here; session logs are also saved to disk in botLANd’s app data folder. Keys are redacted, but other server output may be sensitive - review logs before sharing.')}
      </div>
    </section>
  );
});
