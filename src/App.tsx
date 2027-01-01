import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import {
  Activity, ArrowLeft, ArrowRight, Check, ChevronRight, Copy,
  Download, ExternalLink, FolderOpen, Gamepad2, Info, KeyRound, LayoutDashboard,
  ListFilter, Map as MapIcon, Play, Radio, RefreshCw, RotateCw, Save, Search,
  Server, Settings2, ShieldCheck, SlidersHorizontal, Square, Terminal,
  TriangleAlert, Users, X,
} from 'lucide-react';
import type { ArtworkKind, BotStatus, FirewallStatus, Game, GameId, LogEntry, MapData, ServerLiveInfo, Snapshot } from './types';
import ConfigWorkspace from './ConfigWorkspace';
import { confirmAction, ConfirmHost } from './confirm';
import { t, tp, translate, useLocale, setLocale, localeTag, LOCALES, type MessageKey } from './i18n';
import { appendLogs, loadGameLogs } from './logStore';
import { gameMapName } from './mapNames';
import {
  BusyIndicator, RecentActivity, StateChip, UptimeClock,
  artworkUrl, artworkVersion, busyText, gameCodes, statusLabel,
} from './components/LiveIndicators';
import { GameCard } from './components/GameCard';
import { ConsolePanel } from './components/ConsolePanel';
import AppUpdatePanel from './components/AppUpdatePanel';
import './artwork.css';

type Tab = 'overview' | 'configuration' | 'rotation' | 'console';
const tabs: { id: Tab; label: MessageKey; icon: typeof Activity }[] = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'configuration', label: 'Configuration', icon: SlidersHorizontal },
  { id: 'rotation', label: 'Maps & modes', icon: MapIcon },
  { id: 'console', label: 'Console', icon: Terminal },
];

function displayError(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^Error invoking remote method '[^']+': Error: /, '');
}
// Fixed, non-secret key-service messages from the main process (see manager.cjs / key-store.cjs).
const knownKeyErrors = [
  'The saved key file (keys.json) is damaged. Click Reset key storage, then paste the key again.',
  'Windows encryption is unavailable for this user, so the key cannot be stored securely.',
  'Secure key storage is unavailable.',
  'Stored server keys are unavailable.',
  'Could not encrypt server key.',
  'Invalid server key.',
  'Key storage was not damaged, so nothing was changed.',
];
function formatDate(date: string) { const parsed = new Date(date); return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleString(localeTag()); }
// Update-check status codes come from the main process; show them as plain language.
const updateStatusText: Record<string, string> = {
  current: 'Up to date with the latest check',
  'not-modified': 'Checked; no upstream change',
  cached: 'Checked recently',
  offline: 'Could not reach GitHub; retrying later',
  'rate-limited': 'GitHub rate limit reached; retrying later',
  unsupported: 'No verified upstream release',
  disabled: 'Update checks are off',
};
function updateStatus(code: string) { return translate(updateStatusText[code] || code); }

function VisibilitySwitch({ game, disabled, onChange }: { game: Game; disabled: boolean; onChange: (lan: boolean) => void }) {
  if (game.id === 'bo1') return <span className="visibility-locked" role="note" aria-label={t('Public only. Black Ops has no LAN launch flag and requires a verified firewall rule allowing inbound UDP from any address.')} title={t('Black Ops always launches public. A matching public inbound UDP firewall rule is required before Start.')}>{t('PUBLIC ONLY')}</span>;
  return <span className={`visibility-switch ${game.options.lan ? 'lan' : 'public'}`} role="group" aria-label={t('Saved server visibility for next start')}><span className="visibility-caption">{t('NEXT START')}</span>
    <button type="button" aria-pressed={game.options.lan} disabled={disabled} title={t('Saved for next start: LAN visibility. Does not change a running server or its firewall rule.')} onClick={() => onChange(true)}>{t('LAN')}</button>
    <button type="button" aria-pressed={!game.options.lan} disabled={disabled} title={t('Saved for next start: public visibility. Does not change a running server or its firewall rule; outside players also need UDP {port} forwarded on your router.', { port: game.options.port })} onClick={() => onChange(false)}>{t('Public')}</button>
  </span>;
}

function FirewallPanel({ game, status, busy, onApply, onRemove }: { game: Game; status: FirewallStatus | null; busy: boolean; onApply: () => void; onRemove: () => void }) {
  if (!status) return <p className="firewall-note">{t('Checking the Windows firewall rule…')}</p>;
  const titles: Record<string, string> = { missing: t('NO RULE'), lan: t('LAN-ONLY INBOUND'), any: t('PUBLIC INBOUND'), drift: t('MISMATCHED RULE'), unknown: t('STATUS UNKNOWN') };
  // BO1 always launches public, so its rule is open to any address (mirrors firewallScope).
  const lanRule = game.id !== 'bo1' && game.options.lan;
  const matchesVisibility = status.managed === true && status.state === (lanRule ? 'lan' : 'any');
  // While running, the rule follows the port the server was launched with.
  const pendingPort = game.activePort != null && game.activePort !== game.options.port;
  const observedLabel = status.state === 'lan' ? t('LAN-only inbound (local subnet)') : status.state === 'any' ? t('Public inbound (any address)') : titles[status.state].toLowerCase();
  const applyPort = game.activePort ?? game.options.port;
  return <div>
    <div className="firewall-row">
      <span className={`fw-chip ${status.state}`}><ShieldCheck size={14} aria-hidden="true" /> {titles[status.state]}</span>
      {(!matchesVisibility || status.legacy) && <button className="button outline-button firewall-apply" disabled={busy} title={t('Windows asks for administrator approval')} onClick={onApply}>{status.legacy ? t('Replace with botLANd rule') : status.state === 'missing' ? t('Create firewall rule') : status.state === 'unknown' ? t('Apply firewall rule') : t('Update firewall rule')}</button>}
      {/* Never offer to remove an unrelated or unmarked administrator rule. */}
      {status.managed && <button className="inline-link" disabled={busy || (game.id === 'bo1' && game.status !== 'stopped')} title={game.id === 'bo1' && game.status !== 'stopped' ? t('Stop BO1 before removing its required public firewall rule') : undefined} onClick={onRemove}>{t('Remove rule')} <ArrowRight size={13} aria-hidden="true" /></button>}
    </div>
    {status.legacy && <p className="firewall-note">{t('This unmarked rule may have come from the old launcher scripts. Replace it with a verified botLANd rule before removing it; an unrelated or mismatched rule must be handled in Windows Firewall.')}</p>}
    {status.state === 'drift' && !status.legacy && !status.managed && <p className="firewall-note">{t('A different or ambiguous rule uses this name. botLANd will not remove it; inspect it in Windows Firewall before trying to create a managed rule.')}</p>}
    {status.state === 'unknown' && <p className="firewall-note">{t('The current rule could not be read. Use Refresh server status (top right) to check again, or apply the rule to replace it.')}</p>}
    <div className="firewall-spec firewall-hint">
      <div><strong>{t('Observed rule:')}</strong> {t('{observed} on UDP {port}.', { observed: observedLabel, port: status.port })}</div>
      <div><strong>{t('Apply target:')}</strong> {t('{scope} inbound UDP {applyPort} ({target}).', { scope: lanRule ? t('LAN only') : t('Public'), applyPort, target: lanRule ? t('local subnet') : t('any address') })}</div>
      <p>{t('Firewall changes apply immediately, even mid-match; they do not change the running server’s launch visibility. Windows asks for administrator approval.')}{pendingPort ? ` ${t('The apply target uses the running server’s port; update it after the restart to move it to UDP {port}.', { port: game.options.port })}` : ''}{game.id === 'bo1' ? ` ${t('Black Ops always launches public and needs this rule to accept players beyond your LAN.')}` : ''}{lanRule ? ` ${t('LAN players connect to your PC’s local IP and need no router changes.')}` : ` ${t('Players beyond your home network also need UDP {port} opened or forwarded in your router settings — the firewall rule only covers this PC.', { port: status.port })}`}</p>
    </div>
  </div>;
}

function ConnectPanel({ game, busy, onCopy, onCopyCommand }: { game: Game; busy: boolean; onCopy: (address: string) => void; onCopyCommand: (command: string) => void }) {
  const [selectedAddress, setSelectedAddress] = useState<string | null>(null);
  if (game.status !== 'running') return null;
  const candidates = game.connect.candidates;
  const selected = candidates.find(candidate => candidate.connectAddress === selectedAddress)
    || (!game.connect.ambiguous ? candidates.find(candidate => candidate.address === game.connect.primaryAddress || candidate.connectAddress === game.connect.primaryAddress) || (candidates.length === 1 ? candidates[0] : undefined) : undefined);
  const serverName = game.config.sv_hostname?.replace(/\^[0-9:;]/g, '').trim();
  return <section className="panel connect-panel"><div className="panel-heading compact"><div><span className="section-kicker">{t('JOIN THIS SERVER')}</span><h2 className="h3-style">{t('Connect address')}</h2></div><Radio size={18} aria-hidden="true" /></div>
    {game.id === 'bo1' && <div className="connect-bo1-note"><p className="setup-copy"><strong>{t('Black Ops 1:')}</strong> {t('The')} <code>connect</code> {t('console command does not work. Players must join through the in-game server browser.')}</p>{serverName && <p className="connect-scope">{t('Server browser name:')} <strong>{serverName}</strong></p>}</div>}
    {game.connect.ambiguous && <p className="setup-copy">{t('More than one local network interface is available. Choose the address for the network your players use.')}</p>}
    {candidates.length > 1 && <label className="connect-choice" htmlFor={`connect-${game.id}`}>{t('Network interface')}<select id={`connect-${game.id}`} value={selected?.connectAddress || ''} onChange={event => setSelectedAddress(event.target.value || null)}><option value="">{t('Choose an interface')}</option>{candidates.map(candidate => <option key={`${candidate.adapter}-${candidate.connectAddress}`} value={candidate.connectAddress}>{candidate.label} · {candidate.address} ({candidate.scope})</option>)}</select></label>}
    <div className="connect-row"><code>{selected?.connectAddress || (!game.connect.ambiguous ? game.connect.primaryAddress : null) || (candidates.length ? t('Choose an interface above') : t('No address available'))}</code><button className="button outline-button" disabled={busy || !selected} onClick={() => { if (selected) onCopy(selected.connectAddress); }}><Copy size={14} aria-hidden="true" /> {t('Copy')}</button>{game.id !== 'bo1' && selected && <button className="button outline-button" disabled={busy} title={t('Copy the in-game console command: connect {address}', { address: selected.connectAddress })} onClick={() => onCopyCommand(`connect ${selected.connectAddress}`)}><Terminal size={14} aria-hidden="true" /> {t('Copy command')}</button>}</div>
    {selected && <p className="connect-scope">{selected.label} · {t('{scope} interface ({adapter})', { scope: selected.scope, adapter: selected.adapter })}</p>}
    <p className="connect-disclosure">{t('These are this PC’s interface addresses, not a verified internet/WAN address. Players outside your network may need router port forwarding; Public mode alone does not make a server reachable.')}</p>
  </section>;
}

// Owns its countdown timer so the 1 s tick re-renders only this panel.
function RestartPanel({ game, busy, onChange }: { game: Game; busy: boolean; onChange: (enabled: boolean) => void }) {
  const [now, setNow] = useState(() => Date.now());
  const counting = game.status === 'restarting' && !!game.restart.nextAttemptAt;
  useEffect(() => {
    if (!counting) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [counting, game.restart.nextAttemptAt]);
  if (!game.installed && game.status === 'stopped') return null;
  const seconds = game.restart.nextAttemptAt ? Math.max(0, Math.ceil((new Date(game.restart.nextAttemptAt).getTime() - now) / 1000)) : null;
  return <section className="panel restart-panel"><div className="panel-heading compact"><div><span className="section-kicker">{t('SERVER RECOVERY')}</span><h2 className="h3-style">{t('Automatic restart')}</h2></div></div>
    <label className="toggle-row"><span className={`toggle ${game.restart.enabled ? 'on' : ''}`}><input type="checkbox" role="switch" aria-label={t('Restart {game} after an unexpected exit', { game: game.short })} checked={game.restart.enabled} disabled={busy} onChange={event => onChange(event.target.checked)} /><span /></span><span><strong>{t('Restart after an unexpected exit')}</strong><small>{game.restart.enabled ? t('On') : t('Off by default')} {t('· Manual Stop cancels pending retries.')}</small></span></label>
    {(game.status === 'restarting' || game.restart.cutOff || game.restart.attempts > 0) && <>
      {/* The visible sentence counts down once a second, so it is kept out of
          the live region; the announcement only changes when the state does. */}
      <p className={`restart-state ${game.restart.cutOff ? 'restart-cutoff' : ''}`}>{game.restart.cutOff ? t('Automatic restart stopped. Check the console for the reason, then start manually when ready.') : game.status === 'restarting' ? (seconds !== null ? t('Restart attempt {attempt} in {seconds}s. Use Stop server to cancel.', { attempt: game.restart.attempts, seconds }) : t('Restart attempt {attempt} pending. Use Stop server to cancel.', { attempt: game.restart.attempts })) : tp('{count} restart attempt this session.', '{count} restart attempts this session.', game.restart.attempts, { count: game.restart.attempts })}</p>
      <div className="sr-only" role="status">{game.restart.cutOff ? t('Automatic restart stopped. Check the console for the reason, then start manually when ready.') : game.status === 'restarting' ? t('Restart attempt {attempt} pending. Use Stop server to cancel.', { attempt: game.restart.attempts }) : tp('{count} restart attempt this session.', '{count} restart attempts this session.', game.restart.attempts, { count: game.restart.attempts })}</div>
    </>}
  </section>;
}

function OrphanWarning({ game, busy, onRescan }: { game: Game; busy: boolean; onRescan: () => void }) {
  if (!game.orphan) return null;
  const pid = game.orphan.pid;
  return <div className="orphan-warning" role="status"><TriangleAlert size={18} aria-hidden="true" /><div><strong>{t('Possible server process detected (not managed)')}</strong><p>{pid != null ? `PID ${pid}` : t('Unidentified process')} {t('· UDP')} {game.orphan.port}. {game.orphan.reason} {pid != null ? t('Inspect this PID in Windows Task Manager before starting another server.') : t('An ambiguous result means the owning process could not be identified; check Task Manager before starting another server.')} {t('botLANd cannot adopt or stop it.')}</p><button className="inline-link" disabled={busy} onClick={onRescan}><RefreshCw size={14} aria-hidden="true" /> {t('Rescan processes')}</button></div></div>;
}

function keyUnavailableCopy(reason: Game['keyReason']) {
  if (reason === 'damaged') return t('The saved key file is damaged, so no keys can be read or saved. Reset key storage (the old file is kept, not deleted), then paste your key again.');
  if (reason === 'encryption-unavailable') return t('Windows encryption is not available for this user, so keys cannot be stored securely. Sign in with a normal Windows account and check Windows encryption. Keys are never stored in plain text.');
  return t('The saved key can no longer be read by this Windows profile. It was probably saved under a different account or profile. Paste your key again below to replace it.');
}

function KeyPanel({ game, draft, busy, saving, onDraft, onSave, onRemove, onReset, onKeyPage }: { game: Game; draft: string; busy: boolean; saving: boolean; onDraft: (value: string) => void; onSave: () => void; onRemove: () => void; onReset: () => void; onKeyPage: () => void }) {
  if (game.keyStatus === 'not-required') return null;
  const unavailable = game.keyStatus === 'unavailable';
  // The form must stay available for an unreadable key (pasting replaces it). It
  // is only hidden when saving cannot work until something else is fixed first.
  const canPaste = !unavailable || game.keyReason === 'unreadable' || !game.keyReason;
  const demo = document.documentElement.dataset.demo === 'true';
  const badge = game.keyStatus === 'stored' ? (demo ? t('DEMO KEY SET') : t('KEY STORED')) : !unavailable ? t('KEY MISSING') : game.keyReason === 'damaged' ? t('FILE DAMAGED') : game.keyReason === 'encryption-unavailable' ? t('UNAVAILABLE') : t('RE-ENTER KEY');
  return <section className="panel key-panel" id={`key-panel-${game.id}`}><div className="panel-heading compact"><div><span className="section-kicker">{t('PLUTONIUM ACCESS')}</span><h2 className="h3-style">{t('Server key')}</h2></div><span className={`key-state ${game.keyStatus}`}>{badge}</span></div>
    <p className="setup-copy">{demo ? t('Browser-only preview: key status is a temporary sample. No real server key is needed or saved.') : game.keyStatus === 'stored' ? t('A key is available for the next launch. Its value is never shown here.') : unavailable ? keyUnavailableCopy(game.keyReason) : t('A server key is needed before this Plutonium server can launch.')}</p>
    {game.keyReason === 'damaged' && <button className="button outline-button" disabled={busy} onClick={onReset}>{t('Reset key storage')}</button>}
    {canPaste && <form className="key-form" autoComplete="off" onSubmit={event => { event.preventDefault(); onSave(); }}><label htmlFor={`key-${game.id}`}>{t('Paste your own server key')}</label><div className="key-input-row"><input id={`key-${game.id}`} type="password" value={draft} onChange={event => onDraft(event.target.value)} autoComplete="off" spellCheck={false} placeholder={t('Paste key (hidden)')} disabled={busy} /><button className="button primary-button" type="submit" disabled={busy || !draft.trim()}>{saving ? t('Saving…') : game.keyStatus === 'stored' ? t('Replace key') : t('Save key')}</button></div></form>}
    <div className="key-actions"><button className="inline-link" disabled={busy} onClick={onKeyPage}>{t('Get a key from Plutonium')} <ExternalLink size={14} aria-hidden="true" /></button>{game.keyStatus === 'stored' && <button className="inline-link" disabled={busy} onClick={onRemove}>{t('Remove saved key')} <X size={14} aria-hidden="true" /></button>}</div>
    <p className="key-note">{demo ? t('Demo only: enter a placeholder, not a real key. The preview remembers only whether you entered one until this page reloads; it does not encrypt or persist keys.') : t('Create a key for {game} on the Plutonium website, copy it, then paste it above. It is encrypted with your Windows account and stored only on this PC.', { game: game.title })}</p>
    <p className="key-warning"><Info size={15} aria-hidden="true" /> {demo ? t('This browser preview never launches a game or stores a key.') : t('The key is never displayed here, but the game still receives it on its process command line, where local process inspection may reveal it.')}</p>
  </section>;
}

type BotOperation = 'install' | 'update' | 'reinstall' | 'remove';
function BotPanel({ game, status, loading, error, busy, updateAvailable, onRetry, onAction, onChannel, onOpenReleases }: {
  game: Game; status: BotStatus | null; loading: boolean; error: string | null; busy: boolean; updateAvailable: boolean | null;
  onRetry: () => void; onAction: (operation: BotOperation) => void; onChannel: (channel: 'stable' | 'development') => void; onOpenReleases: () => void;
}) {
  const locked = busy || game.modBusy || game.engineBusy || game.status !== 'stopped' || !game.installed;
  const known = status?.state === 'installed';
  const unknown = status?.state === 'unknown';
  const developmentSupported = game.id === 'cod4' || game.id === 'bo2';
  // Respect pin-or-refuse before clicking: a newer unpinned Stable tag cannot
  // be installed until a botLANd release pins its SHA-256 digest.
  const unpinnedStable = status?.channel === 'stable' && status.source.verified === false;
  const canInstallSource = Boolean(status?.source.supported && status.source.installable !== false && !unpinnedStable);
  return <section className="panel bot-panel"><div className="panel-heading compact"><div><span className="section-kicker">{t('MOD MANAGEMENT')}</span><h2 className="h3-style">{t('Bot Warfare')}</h2></div>{updateAvailable === true && <span className={`bot-update-badge ${unpinnedStable ? 'bot-update-pending' : ''}`}>{unpinnedStable ? t('BOTLAND UPDATE NEEDED') : t('UPDATE AVAILABLE')}</span>}</div>
    {!game.installed ? <p className="setup-copy">{t('Choose a game folder before managing Bot Warfare.')}</p> : loading ? <p className="setup-copy" role="status">{t('Reading local Bot Warfare status…')}</p> : error ? <div className="bot-status-note" role="status"><Info size={16} aria-hidden="true" /><span>{error} {t('Your server controls remain available.')}</span><button className="inline-link" disabled={busy} onClick={onRetry}>{t('Retry')}</button></div> : status && <>
      <div className="bot-state-row"><strong>{known ? t('Managed installation') : unknown ? t('Existing files (unmanaged)') : t('Not installed')}</strong>{game.modBusy && <span>{t('Mod operation in progress…')}</span>}</div>
      <p className="bot-path" title={status.targetPath}>{status.targetPath}</p>
      {known && status.manifest && <dl className="bot-facts"><div><dt>{t('Version')}</dt><dd>{status.manifest.ref} <small>({status.manifest.channel}, {status.manifest.refType})</small></dd></div><div><dt>{t('Source')}</dt><dd>{status.manifest.repo}</dd></div><div><dt>{t('SHA-256')}</dt><dd title={status.manifest.sha256}>{status.manifest.sha256}</dd></div><div><dt>{t('Installed')}</dt><dd>{formatDate(status.manifest.date)}</dd></div></dl>}
      {unknown && <p className="bot-caution"><TriangleAlert size={16} aria-hidden="true" /> {t('Files already exist but their version is unknown. Installing replaces them with the latest Bot Warfare. The old files are not kept.')}</p>}
      {unpinnedStable && <div className="bot-caution" role="status"><Info size={16} aria-hidden="true" /><div><span>{t('Upstream {ref} is newer than the release verified by this version of botLANd. Update botLANd before installing it.', { ref: status.source.ref || '' })}</span> <button className="inline-link" disabled={busy} onClick={onOpenReleases}>{t('Check botLANd releases')} <ExternalLink size={13} aria-hidden="true" /></button></div></div>}
      <div className="bot-source"><strong>{t('Upstream')} {status.source.ref || t('version unavailable')}</strong><span>{updateStatus(status.source.status)}</span>{status.source.notes && <p>{status.source.notes}</p>}</div>
      <div className="bot-actions">
        {(status.state === 'not-installed' || unknown) && <button className="button primary-button" disabled={locked || !canInstallSource} onClick={() => onAction('install')}>{t('Install Bot Warfare')}</button>}
        {known && <button className="button primary-button" disabled={locked || !canInstallSource || updateAvailable !== true} title={unpinnedStable ? t('Update botLANd to install this newer verified release.') : updateAvailable === null ? t('No update information yet. Use Check now on the Dashboard.') : updateAvailable === false ? t('Already up to date.') : undefined} onClick={() => onAction('update')}>{t('Update')}</button>}
        {known && <button className="button outline-button" disabled={locked || !canInstallSource} onClick={() => onAction('reinstall')}>{t('Reinstall')}</button>}
        {known && <button className="button outline-button" disabled={locked} onClick={() => onAction('remove')}>{t('Remove')}</button>}
      </div>
      {locked && <p className="bot-locked-reason" role="status">{!game.installed ? t('Choose a game folder before changing Bot Warfare files.') : game.status !== 'stopped' ? t('Stop the server before changing Bot Warfare files.') : game.modBusy || game.engineBusy || busy ? t('Wait for the current file change to finish.') : t('Wait for the current action to finish.')}</p>}
      <details className="bot-advanced"><summary>{t('Advanced: release channel')}</summary><p>{t('Stable releases are recommended. Development builds may be untested and are an explicit opt-in.')}</p>{developmentSupported ? <div className="bot-channel"><button type="button" aria-pressed={status.channel === 'stable'} disabled={locked} onClick={() => onChannel('stable')}>{t('Stable')}</button><button type="button" aria-pressed={status.channel === 'development'} disabled={locked} onClick={() => onChannel('development')}>{t('Development')}</button></div> : <p>{t('Development builds are not supported for this game; stable releases only.')}</p>}</details>
      {game.id === 'cod4' && <p className="bot-disclaimer">{t('Bot names start with [BOT], as CoD4x hosting rules require. Installations made before botLANd 1.2.33 get these names after Reinstall.')}</p>}
      <p className="bot-disclaimer">{t('Only changes this game\'s Bot Warfare files. No mod is downloaded or installed automatically. Stop the server before making changes.')}</p>
    </>}
  </section>;
}

// One row per setup step. Engine setup points at the shared bottom-left
// sidebar controls; other unfinished steps carry their own action buttons.
interface SetupStep { key: string; title: string; done: boolean; detail: string; optional?: boolean; action?: { label: string; run: () => void; disabled?: boolean; icon?: typeof Activity }; secondary?: { label: string; run: () => void; disabled?: boolean } }
function SetupChecklist({ steps, ready, blockers, start }: { steps: SetupStep[]; ready: boolean; blockers: string[]; start: ReactNode }) {
  const next = steps.find(step => !step.done && !step.optional)?.key;
  const required = steps.filter(step => !step.optional);
  const doneCount = required.filter(step => step.done).length;
  // Every checklist step can be green while a preflight blocker still refuses
  // Start (MW3 runtime files, an interrupted engine update). Say so instead of
  // claiming the checklist is finished.
  const blocked = !ready && required.every(step => step.done);
  // A finished checklist collapses to what still matters: open steps and Start.
  const [expanded, setExpanded] = useState(false);
  const collapsed = ready && !expanded;
  return <section className="panel setup-wizard" aria-label={t('Setup checklist')}>
    <div className="panel-heading"><div className="panel-icon"><Gamepad2 size={19} aria-hidden="true" /></div><div><span className="section-kicker">{ready ? t('ALL SET') : t('GETTING STARTED')}</span><h2>{t('Setup checklist')}</h2></div><span className={`readiness-pill ${ready ? 'good' : 'bad'}`}>{blocked ? t('CHECK REQUIRED') : t('{done} / {total} DONE', { done: doneCount, total: required.length })}</span></div>
    {ready && <button className="inline-link setup-toggle" aria-expanded={expanded} onClick={() => setExpanded(previous => !previous)}>{expanded ? t('Hide completed steps') : t('Show completed steps ({count})', { count: steps.filter(step => step.done).length })}</button>}
    <ol className="setup-steps">{steps.map((step, index) => collapsed && step.done ? null : (() => {
      const Icon = step.action?.icon;
      return <li key={step.key} className={`setup-step ${step.done ? 'done' : ''} ${step.key === next ? 'current' : ''} ${step.optional ? 'optional' : ''}`}>
        <span className="setup-step-mark" aria-hidden="true">{step.done ? <Check size={15} /> : index + 1}</span>
        <div className="setup-step-body"><strong>{step.title}{step.optional && <small> {t('· recommended')}</small>}<span className="sr-only">{step.done ? t(' (done)') : t(' (to do)')}</span></strong><p>{step.detail}</p></div>
        <div className="setup-step-actions">
          {step.secondary && <button className="inline-link" disabled={step.secondary.disabled} onClick={step.secondary.run}>{step.secondary.label}</button>}
          {step.action && <button className={`button ${step.key === next ? 'primary-button' : 'outline-button'}`} disabled={step.action.disabled} onClick={step.action.run}>{Icon && <Icon size={15} aria-hidden="true" />} {step.action.label}</button>}
        </div>
      </li>;
    })())}
      <li className={`setup-step final ${ready ? 'current' : ''}`}><span className="setup-step-mark" aria-hidden="true"><Play size={14} fill="currentColor" /></span><div className="setup-step-body"><strong>{ready ? t('Ready to start') : blocked ? t('One check still blocks Start') : t('Start your server')}</strong><p>{ready ? t('Everything is in place. Settings and maps can still be changed at any time; they apply on the next start.') : blocked ? (blockers[0] || t('Resolve the highlighted check above to unlock Start.')) : t('Finish the steps above to unlock Start.')}</p></div><div className="setup-step-actions">{start}</div></li>
    </ol>
  </section>;
}

function Logo() { return <div className="brand-symbol" aria-hidden="true"><span /><span /><span /></div>; }

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const locale = useLocale();
  const [selectedId, setSelectedId] = useState<GameId | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [mapCache, setMapCache] = useState<Partial<Record<GameId, MapData & { gamePath: string }>>>({});
  const [artRevision, setArtRevision] = useState<Partial<Record<GameId, number>>>({});
  const [heroReady, setHeroReady] = useState<Record<string, boolean>>({});
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapSearch, setMapSearch] = useState('');
  const [selectedMapsOnly, setSelectedMapsOnly] = useState(false);
  const [mapSelection, setMapSelection] = useState<string[]>([]);
  const [portDraft, setPortDraft] = useState('');
  const [modeDraft, setModeDraft] = useState('');
  const portInput = useRef<HTMLInputElement | null>(null);
  const mapGroup = useRef<HTMLDivElement | null>(null);
  const [shuffleDraft, setShuffleDraft] = useState(true);
  // Scoped busy tracking: a slow engine update or Bot Warfare download on one
  // game never locks Start, Config, or Firewall actions on unrelated games.
  const [busyJobs, setBusyJobs] = useState<Record<string, string>>({});
  const busyLocks = useRef(new Set<string>());
  const [liveInfo, setLiveInfo] = useState<Partial<Record<GameId, ServerLiveInfo | null>>>({});
  // Log lines arrive one IPC event per line; coalesce them into one render.
  const pendingLogs = useRef<Partial<Record<GameId, LogEntry[]>>>({});
  const logFlush = useRef<number | null>(null);
  // Stop requests are tracked per game, independent of busy flags.
  const [stopRequests, setStopRequests] = useState<GameId[]>([]);
  const stopLocks = useRef(new Set<GameId>());
  const [configDirty, setConfigDirty] = useState(false);
  const [configBusy, setConfigBusy] = useState(false);
  const rotationDraft = useRef<{ id: GameId | null; path: string; dirty: boolean; ready?: boolean }>({ id: null, path: '', dirty: false });
  const lastMapScan = useRef<{ id: GameId; path: string; maps: string[] } | null>(null);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [firewallStatus, setFirewallStatus] = useState<FirewallStatus | null>(null);
  const [bo1DashboardFirewall, setBo1DashboardFirewall] = useState<FirewallStatus | null>(null);
  const previousSelectedRef = useRef<GameId | null>(null);
  // `scope` ties a message to the page it came from (a game id, or null for the
  // Dashboard), so a slow action never reports on another game's page.
  const [notice, setNotice] = useState<{ text: string; error: boolean; scope?: GameId | null } | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [botState, setBotState] = useState<{ id: GameId; path: string; status: BotStatus | null; error: string | null; loading: boolean } | null>(null);
  const [botRevision, setBotRevision] = useState(0);
  const mainPane = useRef<HTMLElement | null>(null);
  const focusAfterNavigation = useRef(false);
  const focusAfterTab = useRef<Tab | null>(null);
  const focusAfterTabFrame = useRef<number | null>(null);
  const snapshotVersion = useRef(0);
  const snapshotRequest = useRef(0);
  // The game page currently open, readable from async callbacks that outlive a render.
  const selectedRef = useRef<GameId | null>(null);
  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);
  useEffect(() => { setLocale(snapshot?.locale || 'en'); }, [snapshot?.locale]);

  const activeBusyEntry = Object.entries(busyJobs)[0];
  const anyBusyLabel = activeBusyEntry ? activeBusyEntry[1] : null;
  const globalBusy = Boolean(busyJobs.global);
  const gameBusyLabel = (id: GameId) => busyJobs[id] || busyJobs.global || null;
  const isGameBusy = (id: GameId) => Boolean(busyJobs[id] || busyJobs.global);

  // Snapshots carry no log lines. Seed each game once from getLogs, and again
  // whenever a session starts (status leaves 'stopped').
  const knownStatus = useRef(new Map<GameId, Game['status']>());
  const syncLogs = (games: Game[]) => {
    for (const entry of games) {
      const previous = knownStatus.current.get(entry.id);
      knownStatus.current.set(entry.id, entry.status);
      if (previous === undefined || (previous === 'stopped' && entry.status !== 'stopped')) void loadGameLogs(entry.id);
    }
  };
  useEffect(() => { if (selectedId) void loadGameLogs(selectedId); }, [selectedId]);
  useEffect(() => {
    let active = true;
    const version = snapshotVersion.current;
    const request = ++snapshotRequest.current;
    window.manager.snapshot().then(data => { if (active && version === snapshotVersion.current && request === snapshotRequest.current) { syncLogs(data.games); setSnapshot(data); } }).catch(error => { if (active && version === snapshotVersion.current && request === snapshotRequest.current) setNotice({ text: displayError(error), error: true }); });
    const unsubscribe = window.manager.subscribe(event => {
      if (!active) return;
      // Only full state events supersede an in-flight snapshot request; a log
      // line must not cause a fresh snapshot to be dropped.
      if (event.type === 'state') { snapshotVersion.current++; syncLogs(event.snapshot.games); setSnapshot(event.snapshot); }
      else if (event.type === 'log') {
        // One event per line would re-render the whole app per line; coalesce.
        (pendingLogs.current[event.id] ||= []).push(event.entry);
        if (logFlush.current === null) {
          logFlush.current = window.setTimeout(() => {
            logFlush.current = null;
            const batch = pendingLogs.current;
            pendingLogs.current = {};
            // Only the console subscribes to the log store; App does not re-render.
            appendLogs(batch);
          }, 80);
        }
      }
    });
    return () => { active = false; unsubscribe(); if (logFlush.current !== null) { window.clearTimeout(logFlush.current); logFlush.current = null; } pendingLogs.current = {}; };
  }, []);

  // Poll local loopback UDP getinfo for running managed servers only.
  const runningIdsKey = snapshot?.games.filter(entry => entry.status === 'running').map(entry => `${entry.id}:${entry.activePort ?? entry.options.port}`).join(',') || '';
  useEffect(() => {
    const runningIds = runningIdsKey ? runningIdsKey.split(',').map(item => item.split(':')[0] as GameId) : [];
    if (!runningIds.length) { setLiveInfo({}); return; }
    let active = true;
    const poll = () => {
      for (const id of runningIds) {
        if (typeof window.manager.queryServer !== 'function') continue;
        window.manager.queryServer(id)
          .then(info => { if (active) setLiveInfo(previous => ({ ...previous, [id]: info })); })
          .catch(() => { /* Loopback query is best-effort telemetry. */ });
      }
    };
    poll();
    const timer = window.setInterval(poll, 12_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [runningIdsKey]);

  const game = snapshot?.games.find(entry => entry.id === selectedId);
  const heroUrl = (id: GameId, gamePath: string) => artworkUrl(id, 'hero', artworkVersion(gamePath, artRevision[id] || 0));
  const bumpArtwork = (id: GameId, kind: ArtworkKind) => {
    setArtRevision(previous => ({ ...previous, [id]: (previous[id] || 0) + 1 }));
    if (kind === 'hero') setHeroReady(previous => ({ ...previous, [id]: false }));
  };
  useEffect(() => {
    const label = tabs.find(item => item.id === tab)?.label || 'Overview';
    document.title = selectedId ? t('{game} — {section} · botLANd', { game: game?.short || selectedId, section: translate(label) }) : t('botLANd Server Manager');
  }, [selectedId, tab, game?.short, locale]);
  useEffect(() => {
    if (focusAfterNavigation.current) {
      focusAfterTab.current = null;
      if (focusAfterTabFrame.current !== null) window.cancelAnimationFrame(focusAfterTabFrame.current);
      focusAfterTabFrame.current = null;
      return;
    }
    if (focusAfterTab.current !== tab) return;
    const target = focusAfterTab.current;
    focusAfterTab.current = null;
    if (focusAfterTabFrame.current !== null) window.cancelAnimationFrame(focusAfterTabFrame.current);
    focusAfterTabFrame.current = window.requestAnimationFrame(() => {
      focusAfterTabFrame.current = null;
      document.getElementById(`tab-${target}`)?.focus();
    });
  }, [tab]);
  useEffect(() => {
    if (focusAfterNavigation.current) {
      focusAfterNavigation.current = false;
      focusAfterTab.current = null;
      if (focusAfterTabFrame.current !== null) window.cancelAnimationFrame(focusAfterTabFrame.current);
      focusAfterTabFrame.current = null;
      mainPane.current?.focus();
    }
  }, [selectedId, tab]);
  // Preserve an unsaved editor when its installation temporarily disappears.
  // The user can explicitly discard it, or wait for the folder to return.
  useEffect(() => {
    if (!game || tab === 'overview' || game.installed) return;
    if (tab === 'console' && game.status !== 'stopped') return;
    if (tab === 'configuration' && (configDirty || configBusy)) return;
    if (tab === 'rotation' && rotationDraft.current.id === game.id && rotationDraft.current.dirty) return;
    setTab('overview');
  }, [game?.installed, game?.status, game?.id, tab, configDirty, configBusy]);
  const currentBotState = game && botState?.id === game.id && botState.path === game.gamePath ? botState : null;
  const maps = selectedId && game?.installed && mapCache[selectedId]?.gamePath === game.gamePath ? mapCache[selectedId] : undefined;
  useEffect(() => {
    if (!game || rotationDraft.current.dirty) return;
    rotationDraft.current.path = game.gamePath;
    // Drafts now hold this game's saved values; until then a stale draft from
    // an earlier visit must not be mistaken for unsaved edits.
    rotationDraft.current.ready = true;
    setPortDraft(String(game.options.port));
    setModeDraft(game.options.mode);
    setShuffleDraft(game.options.shuffle);
  }, [selectedId, game?.gamePath, game?.options.port, game?.options.mode, game?.options.shuffle]);
  useEffect(() => {
    // A scan abandoned by switching games never reaches its own `finally`, so clear the flag here.
    if (!selectedId || !game?.installed || !game.gamePath) { setMapLoading(false); return; }
    let active = true;
    setMapLoading(true);
    setMapError(null);
    // A failed refresh must not leave an old map list available for saving.
    setMapCache(previous => { const next = { ...previous }; delete next[selectedId]; return next; });
    window.manager.maps(selectedId).then(data => {
      if (!active) return;
      setMapCache(previous => ({ ...previous, [selectedId]: { ...data, gamePath: game.gamePath } }));
      const previousScan = lastMapScan.current;
      lastMapScan.current = { id: selectedId, path: game.gamePath, maps: data.maps };
      // Preserve edits on rescan. If the draft included every previously installed
      // map, extend that intention to newly discovered maps (including a port-only
      // edit); otherwise leave the user's explicit subset untouched.
      if (rotationDraft.current.id === selectedId && rotationDraft.current.dirty) {
        if (rotationDraft.current.path === game.gamePath && previousScan?.id === selectedId && previousScan.path === game.gamePath && previousScan.maps.length) {
          setMapSelection(previous => previousScan.maps.every(map => previous.includes(map)) ? data.maps : previous);
        }
      } else {
        setMapSelection(game.options.selectedMaps.length ? game.options.selectedMaps.filter(map => data.maps.includes(map)) : data.maps);
        setModeDraft(data.modes.some(option => option.value === game.options.mode) ? game.options.mode : (data.modes[0]?.value || ''));
      }
    }).catch(error => {
      if (!active) return;
      setMapError(displayError(error));
      setNotice({ text: t('Map scan failed: {message}', { message: displayError(error) }), error: true, scope: selectedId });
    }).finally(() => { if (active) setMapLoading(false); });
    return () => { active = false; };
  }, [selectedId, game?.installed, game?.gamePath, refreshRevision]);

  const selectedFirewallChanging = selectedId ? (busyJobs[selectedId] === 'fw-apply' || busyJobs[selectedId] === 'fw-remove') : false;
  const bo1FirewallChanging = busyJobs.bo1 === 'fw-apply' || busyJobs.bo1 === 'fw-remove';
  useEffect(() => {
    // Invalidate reads on both sides of an elevated mutation, including reads
    // started by navigation while its administrator prompt is still pending.
    if (selectedFirewallChanging || !selectedId || !game?.installed) { setFirewallStatus(null); return; }
    let active = true;
    setFirewallStatus(null);
    window.manager.firewallStatus(selectedId)
      .then(status => { if (active) setFirewallStatus(status); })
      .catch(() => { if (active) setFirewallStatus({ name: '', port: game?.activePort ?? game?.options.port ?? 0, state: 'unknown' }); });
    return () => { active = false; };
  }, [selectedId, game?.installed, game?.gamePath, game?.options.port, game?.activePort, refreshRevision, selectedFirewallChanging]);

  // The firewall step is optional for LAN in the checklist, but without a
  // matching rule Windows can silently block other PCs. Readiness must not say
  // "Everything looks good" in that state.
  const wantedFirewall = game ? (game.id === 'bo1' || !game.options.lan ? 'any' : 'lan') : null;
  const firewallAdvisory = Boolean(game?.installed && firewallStatus && firewallStatus.state !== wantedFirewall);
  const bo1OnDashboard = snapshot?.games.find(entry => entry.id === 'bo1');
  const bo1Key = bo1OnDashboard?.installed
    ? `${bo1OnDashboard.gamePath}|${bo1OnDashboard.options.port}|${bo1OnDashboard.activePort ?? ''}|${refreshRevision}`
    : '';
  const bo1CheckedKey = useRef('');
  // Keep BO1's verified sidebar/dashboard rule status fresh without spawning a
  // redundant powershell.exe on every switch between non-BO1 games.
  useEffect(() => {
    const cameFromBo1 = previousSelectedRef.current === 'bo1' && selectedId !== 'bo1';
    previousSelectedRef.current = selectedId;
    if (bo1FirewallChanging || selectedId === 'bo1' || !bo1OnDashboard?.installed) {
      if (bo1FirewallChanging || !bo1OnDashboard?.installed) {
        bo1CheckedKey.current = '';
        setBo1DashboardFirewall(null);
      }
      return;
    }
    if (!cameFromBo1 && bo1CheckedKey.current === bo1Key) return;
    let active = true;
    setBo1DashboardFirewall(null);
    window.manager.firewallStatus('bo1').then(status => {
      if (active) { bo1CheckedKey.current = bo1Key; setBo1DashboardFirewall(status); }
    }).catch(() => {
      if (active) setBo1DashboardFirewall({ name: '', port: bo1OnDashboard.options.port, state: 'unknown' });
    });
    return () => { active = false; };
  }, [selectedId, bo1Key, bo1OnDashboard?.installed, bo1OnDashboard?.options.port, bo1FirewallChanging]);

  useEffect(() => {
    if (!selectedId || !game?.installed || !game.gamePath) { setBotState(null); return; }
    let active = true;
    const id = selectedId;
    const path = game.gamePath;
    setBotState({ id, path, status: null, error: null, loading: true });
    window.manager.botStatus(id).then(status => { if (active) setBotState({ id, path, status, error: null, loading: false }); })
      .catch(error => { if (active) setBotState({ id, path, status: null, error: t('Bot Warfare status could not be read: {message}', { message: displayError(error) }), loading: false }); });
    return () => { active = false; };
  }, [selectedId, game?.installed, game?.gamePath, refreshRevision, botRevision]);

  const currentBo1Firewall = selectedId === 'bo1' ? firewallStatus : bo1DashboardFirewall;
  const bo1RuleReady = currentBo1Firewall?.state === 'any' && currentBo1Firewall.managed === true;
  const firewallFor = (entry: Game) => entry.id === 'bo1' ? currentBo1Firewall : null;
  const detectedGames = snapshot?.games.filter(entry => entry.installed) || [];
  // An installation can disappear while its server keeps running. Keep those
  // games visible so their Stop control never disappears from the UI.
  const activeUnavailableGames = snapshot?.games.filter(entry => !entry.installed && entry.status !== 'stopped') || [];
  const dashboardGames = snapshot?.games.filter(entry => entry.installed || entry.status !== 'stopped') || [];
  const missingGames = snapshot?.games.filter(entry => !entry.installed && entry.status === 'stopped') || [];
  const runningGames = snapshot?.games.filter(entry => entry.status === 'running') || [];
  const running = runningGames.length;
  const plutoniumRunning = !!snapshot?.games.some(entry => entry.setup.plutonium !== null && entry.status !== 'stopped' && entry.status !== 'restarting');
  const readyGames = detectedGames.filter(entry => !entry.blockers.length && !entry.engineBusy && entry.status === 'stopped' && (entry.id !== 'bo1' || bo1RuleReady));
  const ready = readyGames.length;
  const visibleMaps = useMemo(() => {
    const term = mapSearch.trim().toLowerCase();
    return (maps?.maps || []).filter(map => {
      if (selectedMapsOnly && !mapSelection.includes(map)) return false;
      if (!term) return true;
      return map.toLowerCase().includes(term) || gameMapName(map, game?.id).toLowerCase().includes(term);
    });
  }, [maps, mapSearch, selectedMapsOnly, mapSelection, game?.id]);
  const savedMaps = game && maps ? (game.options.selectedMaps.length ? game.options.selectedMaps.filter(name => maps.maps.includes(name)) : maps.maps) : [];
  const missingMaps = game && maps ? game.options.selectedMaps.filter(name => !maps.maps.includes(name)) : [];
  const missingDraftMaps = maps ? mapSelection.filter(name => !maps.maps.includes(name)) : [];
  const missingMode = !!game && !!maps && !maps.modes.some(option => option.value === game.options.mode);
  const savedMode = game ? (missingMode ? maps?.modes[0]?.value || game.options.mode : game.options.mode) : '';
  const rotationDirty = !!game && !!maps && !mapLoading && (portDraft !== String(game.options.port) || modeDraft !== savedMode || shuffleDraft !== game.options.shuffle || mapSelection.length !== savedMaps.length || mapSelection.some(name => !savedMaps.includes(name)));
  if (rotationDraft.current.id !== selectedId) rotationDraft.current = { id: selectedId, path: game?.gamePath || '', dirty: false };
  const rotationPathConflict = !!game && rotationDraft.current.dirty && rotationDraft.current.path !== game.gamePath;
  if (game?.installed && maps && !mapLoading && !rotationPathConflict && rotationDraft.current.ready) rotationDraft.current.dirty = rotationDirty;
  const rotationPending = tab === 'rotation' && rotationDraft.current.dirty;
  const unsavedDraft = (tab === 'configuration' && configDirty) || rotationPending;
  useEffect(() => {
    // Closing the window must not silently throw away a draft. The main process
    // turns this guard into a native confirmation dialog via will-prevent-unload.
    if (!unsavedDraft) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [unsavedDraft]);
  // Lets the quit prompt mention unsaved drafts before any server is stopped.
  useEffect(() => { window.manager.setUnsavedChanges(unsavedDraft).catch(() => {}); }, [unsavedDraft]);
  // Validate before saving: an empty or non-numeric draft must not reach the
  // backend as Number('') === 0 or NaN.
  const portText = portDraft.trim();
  const portValid = /^\d+$/.test(portText) && Number(portText) >= 1024 && Number(portText) <= 65535;
  const portConflictGame = game && portValid
    ? snapshot?.games.find(other => other.id !== game.id && (other.installed || other.status !== 'stopped') && (other.activePort ?? other.options.port) === Number(portText))
    : undefined;

  function resetRotationDrafts() {
    if (!game) return;
    setPortDraft(String(game.options.port));
    setModeDraft(savedMode);
    setShuffleDraft(game.options.shuffle);
    setMapSelection(savedMaps);
    rotationDraft.current = { id: game.id, path: game.gamePath, dirty: false, ready: true };
  }
  async function canLeave() {
    if (tab === 'rotation' && game && busyJobs[game.id] === 'rotation') { setNotice({ text: t('Wait for launch options to finish saving before leaving. Stop and Cancel start remain available.'), error: true }); return false; }
    if (tab === 'configuration' && configBusy) { setNotice({ text: t('Finish or close the configuration review before leaving.'), error: true }); return false; }
    if ((tab === 'configuration' && configDirty) || rotationPending) {
      if (!await confirmAction(t('Discard unsaved changes?'), { danger: true, confirmLabel: t('Discard') })) return false;
      if (tab === 'rotation') resetRotationDrafts();
    }
    return true;
  }
  // Return focus to the selected tab after panel content is replaced. This also
  // covers in-panel shortcuts whose triggering control is unmounted.
  async function selectTab(next: Tab) { if (next !== tab && await canLeave()) { focusAfterTab.current = next; setKeyDraft(''); setTab(next); } }
  function tabDisabled(id: Tab) { return !!game && !game.installed && id !== 'overview' && !(id === 'console' && game.status !== 'stopped'); }
  // Roving focus with automatic activation: arrows/Home/End select the next
  // enabled tab. If the unsaved-changes prompt is declined, selection and
  // focus stay on the current tab.
  async function onTabKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    const enabled = tabs.filter(item => !tabDisabled(item.id));
    if (!enabled.length) return;
    const current = enabled.findIndex(item => item.id === (event.target as HTMLElement).dataset?.tab);
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    let next: number;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const forward = (event.key === 'ArrowRight') !== rtl;
      next = current < 0 ? 0 : (current + (forward ? 1 : -1) + enabled.length) % enabled.length;
    } else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else return;
    event.preventDefault();
    const target = enabled[next].id;
    if (target === tab) { document.getElementById(`tab-${target}`)?.focus(); return; }
    // Focus must not strand on an inactive tab while the prompt is open.
    if (!await canLeave()) { document.getElementById(`tab-${tab}`)?.focus(); return; }
    setKeyDraft(''); setTab(target);
    // The confirmation dialog is modal until React unmounts it, so focusing the
    // new tab now would be ignored as inert. Move focus after that commit.
    window.requestAnimationFrame(() => document.getElementById(`tab-${target}`)?.focus());
  }
  async function goHome() { if (await canLeave()) { if (selectedId !== null) focusAfterNavigation.current = true; setKeyDraft(''); setSelectedId(null); setTab('overview'); } }
  // Rescans installations too (which includes the process scan), so a newly
  // installed or moved game is always reachable from the top bar.
  async function refreshWorkspace() {
    if (globalBusy || !await canLeave()) return;
    bo1CheckedKey.current = '';
    setRefreshRevision(previous => previous + 1);
    void action('refresh', () => window.manager.rescanInstallations(), undefined, 'global');
  }
  async function syncSnapshot() {
    const version = snapshotVersion.current;
    const request = ++snapshotRequest.current;
    const data = await window.manager.snapshot();
    if (version === snapshotVersion.current && request === snapshotRequest.current) { syncLogs(data.games); setSnapshot(data); }
  }
  // A completed write must not be reported as a failed write merely because the
  // follow-up status read failed. The mutation and the refresh are separate steps.
  async function syncAfterAction(success?: string, scope: GameId | null = selectedRef.current, versionBefore?: number) {
    // When the main process already broadcast a newer state snapshot during the
    // task, skip the redundant round-trip snapshot().
    if (versionBefore !== undefined && snapshotVersion.current > versionBefore) {
      if (success) setNotice({ text: success, error: false, scope });
      return;
    }
    try {
      await syncSnapshot();
      if (success) setNotice({ text: success, error: false, scope });
    } catch (error) {
      const text = t('Action completed, but the status could not be refreshed: {message}. Use Refresh server status to try again.', { message: displayError(error) });
      setNotice({ text: success ? `${success} ${text}` : text, error: true, scope });
    }
  }
  async function action(label: string, task: () => Promise<unknown>, success?: string, lockKey: GameId | 'global' = 'global') {
    if (busyLocks.current.has('global') || busyLocks.current.has(lockKey)) return;
    busyLocks.current.add(lockKey);
    const scope = selectedRef.current;
    const versionBefore = snapshotVersion.current;
    setBusyJobs(previous => ({ ...previous, [lockKey]: label }));
    setNotice(null);
    try {
      await task();
      await syncAfterAction(success, scope, versionBefore);
    } catch (error) {
      const text = displayError(error);
      const cancelled = label.startsWith('start-') && /Launch cancelled/i.test(text);
      setNotice({ text: cancelled ? t('Server launch cancelled.') : text, error: !cancelled, scope });
    } finally {
      busyLocks.current.delete(lockKey);
      setBusyJobs(previous => {
        const next = { ...previous };
        delete next[lockKey];
        return next;
      });
    }
  }
  const openGame = useCallback(async (id: GameId) => {
    if (!await canLeave()) return;
    if (id !== selectedRef.current || tab !== 'overview') focusAfterNavigation.current = true;
    setKeyDraft(''); setSelectedId(id); setTab('overview'); setMapSearch(''); setSelectedMapsOnly(false); setNotice(null);
  }, [tab, configDirty, configBusy, rotationPending, game, busyJobs]);
  // Never surface arbitrary key-related IPC errors: an underlying error could contain private
  // input. Only the fixed messages in knownKeyErrors are shown. Resolves true when the task succeeded.
  async function keyAction(id: GameId, label: string, task: () => Promise<void>, success: string) {
    if (busyLocks.current.has('global') || busyLocks.current.has(id)) return false;
    busyLocks.current.add(id);
    const scope = selectedRef.current;
    const versionBefore = snapshotVersion.current;
    setBusyJobs(previous => ({ ...previous, [id]: label }));
    setNotice(null);
    try {
      await task();
      if (snapshotVersion.current > versionBefore) {
        setNotice({ text: success, error: false, scope });
      } else {
        try { await syncSnapshot(); setNotice({ text: success, error: false, scope }); }
        catch { setNotice({ text: t('Key action completed, but the key status could not be refreshed. Reopen this game to check it.'), error: true, scope }); }
      }
      return true;
    } catch (error) {
      const shown = displayError(error);
      const known = knownKeyErrors.find(message => shown === message);
      setNotice({ text: known ? t('Key action failed: {message}', { message: translate(known) }) : t('Key action failed. Check that the key service is available and try again.'), error: true, scope });
    } finally {
      busyLocks.current.delete(id);
      setBusyJobs(previous => { const next = { ...previous }; delete next[id]; return next; });
    }
    return false;
  }
  function resetKeyStorage(id: GameId) {
    void confirmAction(t('Set the damaged key file aside? It is renamed (not deleted) and you will need to paste your server keys again.'), { danger: true, confirmLabel: t('Set aside') }).then(confirmed => {
      if (!confirmed) return;
      void keyAction(id, 'key-reset', async () => {
        if (!await window.manager.resetKeyStore()) throw new Error('Key storage was not damaged, so nothing was changed.');
      }, t('Key storage was reset. Paste your server key again.'));
    });
  }
  function savePastedKey(id: GameId) {
    const submitted = keyDraft.trim();
    if (!submitted || isGameBusy(id) || busyLocks.current.has(id)) return;
    setKeyDraft('');
    // A failed save puts the pasted key back so it does not need to be copied again.
    void keyAction(id, 'key-save', () => window.manager.saveKey(id, submitted), document.documentElement.dataset.demo === 'true' ? t('Demo key status set in memory only. No key was stored or encrypted.') : t('Server key saved. The paste field has been cleared.'))
      .then(saved => { if (!saved && selectedRef.current === id) setKeyDraft(current => current || submitted); });
  }
  async function changeArtwork(id: GameId, kind: Exclude<ArtworkKind, 'logo'>) {
    if (isGameBusy(id) || busyLocks.current.has(id)) return;
    busyLocks.current.add(id);
    setBusyJobs(previous => ({ ...previous, [id]: 'artwork' })); setNotice(null);
    try {
      if (await window.manager.chooseArtwork(id, kind)) {
        bumpArtwork(id, kind);
        setNotice({ text: t('Custom {kind} image selected. The image stays on this computer.', { kind: kind === 'hero' ? t('header') : t('card') }), error: false, scope: id });
      }
    } catch (error) { setNotice({ text: displayError(error), error: true, scope: id }); }
    finally {
      busyLocks.current.delete(id);
      setBusyJobs(previous => { const next = { ...previous }; delete next[id]; return next; });
    }
  }
  // Reset one kind at a time: clearing the header must not silently discard a chosen cover.
  async function restoreArtwork(id: GameId, kind: Exclude<ArtworkKind, 'logo'>) {
    if (isGameBusy(id) || busyLocks.current.has(id)) return;
    const label = kind === 'hero' ? 'header' : 'card';
    if (!await confirmAction(t('Use the Steam {kind} image? A custom {kind} you chose earlier will be forgotten (the image file itself is not deleted).', { kind: translate(label) }), { confirmLabel: t('Use Steam image') })) return;
    busyLocks.current.add(id);
    setBusyJobs(previous => ({ ...previous, [id]: 'artwork' })); setNotice(null);
    try {
      await window.manager.resetArtwork(id, kind);
      bumpArtwork(id, kind);
      setNotice({ text: t('Using locally cached Steam {kind} artwork where available.', { kind: translate(label) }), error: false, scope: id });
    } catch (error) { setNotice({ text: displayError(error), error: true, scope: id }); }
    finally {
      busyLocks.current.delete(id);
      setBusyJobs(previous => { const next = { ...previous }; delete next[id]; return next; });
    }
  }
  function saveRotation() {
    if (!game || !maps || mapLoading || mapError || rotationPathConflict || isGameBusy(game.id)) return;
    if (missingDraftMaps.length) {
      setNotice({ text: t('Some selected maps are no longer installed. Remove them from the draft before saving.'), error: true });
      window.requestAnimationFrame(() => mapGroup.current?.focus());
      return;
    }
    if (!portValid) {
      setNotice({ text: t('UDP port must be a whole number between 1024 and 65535.'), error: true });
      window.requestAnimationFrame(() => portInput.current?.focus());
      return;
    }
    if (mapSelection.length < (game.id === 'bo2' ? 2 : 1)) {
      setNotice({ text: game.id === 'bo2' ? t('Black Ops II needs at least two maps.') : t('Choose at least one map for the rotation.'), error: true });
      window.requestAnimationFrame(() => mapGroup.current?.focus());
      return;
    }
    const orderedSelection = maps?.maps.filter(map => mapSelection.includes(map)) || mapSelection;
    // An empty list means "every installed map", so maps installed later join the rotation too.
    const everyMap = !!maps && maps.maps.length > 0 && maps.maps.every(map => mapSelection.includes(map));
    void action('rotation', () => window.manager.saveOptions(game.id, { port: Number(portText), mode: modeDraft, shuffle: shuffleDraft, selectedMaps: everyMap ? [] : orderedSelection }), t('Launch options saved. Rotation will be generated on the next start.'), game.id);
  }
  function toggleMap(name: string) { setMapSelection(previous => previous.includes(name) ? previous.filter(map => map !== name) : [...previous, name]); }
  function selectShownMaps() {
    if (!maps) return;
    if (!mapSearch.trim() && !selectedMapsOnly) { setMapSelection(maps.maps); return; }
    setMapSelection(previous => [...new Set([...previous, ...visibleMaps])]);
  }
  function clearShownMaps() {
    if (!mapSearch.trim() && !selectedMapsOnly) { setMapSelection([]); return; }
    const shown = new Set(visibleMaps);
    setMapSelection(previous => previous.filter(map => !shown.has(map)));
  }
  function changeVisibility(target: Game, next: boolean) {
    if (target.options.lan === next) return;
    const live = target.status === 'running' || target.status === 'starting';
    const router = next ? '' : ` ${t('Players joining from outside your network also need UDP {port} opened on your router.', { port: target.options.port })}`;
    void action('visibility', () => window.manager.saveOptions(target.id, { lan: next }),
      t('{scope} visibility saved. {effect}{router}', { scope: next ? t('LAN') : t('Public'), effect: live ? t('The running server keeps its current visibility until restarted.') : t('Takes effect at the next start.'), router }), target.id);
  }
  async function changeFirewall(target: Game, apply: boolean) {
    if (!apply && !await confirmAction(target.id === 'bo1'
      ? t('Removing the required Black Ops public firewall rule can prevent outside players from connecting. You will need to create it again before the next Start. Continue?')
      : t('Remove the botLANd firewall rule for {game}? This applies immediately, even mid-match.', { game: target.short }), { danger: true, confirmLabel: t('Remove rule') })) return;
    if (target.id === 'bo1') bo1CheckedKey.current = '';
    await action(apply ? 'fw-apply' : 'fw-remove', async () => {
      // Do not publish a completion into a page/cache that may have changed
      // during elevation. Both status effects re-read after this action settles,
      // even on failure (a timed-out prompt may still have changed the rule).
      if (apply) await window.manager.firewallApply(target.id);
      else await window.manager.firewallRemove(target.id);
    }, apply ? t('Firewall rule updated for UDP {port}.', { port: target.activePort ?? target.options.port }) : t('The botLANd firewall rule was removed.'), target.id);
  }
  async function manageBot(target: Game, operation: BotOperation) {
    if (isGameBusy(target.id) || target.modBusy || target.status !== 'stopped' || !target.installed) return;
    const prompts: Partial<Record<BotOperation, string>> = {
      reinstall: t('Reinstall the latest Bot Warfare for {game}? Every Bot Warfare file, including any you edited such as waypoints, is overwritten. The old files are not kept.', { game: target.short }),
      remove: t('Remove Bot Warfare from {game}? This deletes unmodified managed files. Edited files are left in place and reported as unmanaged. Back up any custom changes first.', { game: target.short }),
    };
    if (operation === 'install' && currentBotState?.status?.state === 'unknown' && !await confirmAction(t('Bot Warfare files already exist for {game} that botLANd did not install. Install replaces them with the latest version and the old files are not kept. Continue?', { game: target.short }), { danger: true, confirmLabel: t('Install anyway') })) return;
    if (prompts[operation] && !await confirmAction(prompts[operation], { danger: true, confirmLabel: operation === 'remove' ? t('Remove files') : t('Reinstall') })) return;
    const done: Record<BotOperation, string> = { install: 'installed', update: 'updated', reinstall: 'reinstalled', remove: 'removed' };
    // Re-read status even after a failure: a rolled-back or partial change still alters what is on disk.
    void action(`bot-${operation}`, async () => { try { await window.manager.botAction(target.id, operation); } finally { setBotRevision(previous => previous + 1); } }, t('Bot Warfare {action} for {game}.', { action: translate(done[operation]), game: target.short }), target.id);
  }
  async function changeBotChannel(target: Game, channel: 'stable' | 'development') {
    if (isGameBusy(target.id) || target.modBusy || target.status !== 'stopped') return;
    if (channel === 'development' && !await confirmAction(t('Opt in to development builds for {game}? These builds may be untested. Nothing is installed until you explicitly choose Install or Update.', { game: target.short }), { confirmLabel: t('Opt in') })) return;
    void action('bot-channel', async () => { await window.manager.setBotChannel(target.id, channel); setBotRevision(previous => previous + 1); }, t('Bot Warfare channel set to {channel}. No files were installed.', { channel: translate(channel) }), target.id);
  }
  // Stop and Cancel never wait on busy flags: a long Bot Warfare download or
  // firewall prompt for one game must not block stopping another.
  async function stopServer(id: GameId) {
    if (stopLocks.current.has(id)) return;
    // Stopping a live server ends the match for everyone on it. Cancelling a
    // start or a pending restart has nothing to lose, so it needs no prompt.
    const target = snapshot?.games.find(entry => entry.id === id);
    if (target?.status === 'running' && !await confirmAction(t('Stop the {game} server? This ends the current match for everyone connected.', { game: target.short }), { danger: true, confirmLabel: t('Stop server') })) return;
    stopLocks.current.add(id);
    const scope = selectedRef.current;
    const versionBefore = snapshotVersion.current;
    setStopRequests(previous => [...previous, id]);
    try {
      await window.manager.stop(id);
      if (snapshotVersion.current === versionBefore) {
        try { await syncSnapshot(); }
        catch (error) { setNotice({ text: t('Stop request completed, but the status could not be refreshed: {message}. Use Refresh server status to try again.', { message: displayError(error) }), error: true, scope }); }
      }
    }
    catch (error) { setNotice({ text: t('{game}: {message}', { game: target?.short || t('Server'), message: displayError(error) }), error: true, scope }); }
    finally { stopLocks.current.delete(id); setStopRequests(previous => previous.filter(entry => entry !== id)); }
  }
  async function restartServer(target: Game) {
    if (isGameBusy(target.id) || stopLocks.current.has(target.id) || target.status !== 'running') return;
    if (!await confirmAction(t('Restart the {game} server? This ends the current match and starts a fresh session with your saved settings and rotation.', { game: target.short }), { danger: true, confirmLabel: t('Restart server') })) return;
    void action(`restart-${target.id}`, async () => {
      await window.manager.stop(target.id);
      await window.manager.start(target.id);
    }, t('{game} server restarted.', { game: target.short }), target.id);
  }
  async function startAllReady() {
    if (!readyGames.length || globalBusy) return;
    const targets = readyGames.map(item => item.id);
    void action('bulk-start', async () => {
      const failures: string[] = [];
      for (const id of targets) {
        try { await window.manager.start(id); }
        catch (error) { failures.push(`${snapshot?.games.find(item => item.id === id)?.short || id}: ${displayError(error)}`); }
      }
      if (failures.length) throw new Error(failures.join(' · '));
    }, tp('Started {count} ready server.', 'Started {count} ready servers.', targets.length, { count: targets.length }), 'global');
  }
  async function stopAllRunning() {
    if (!runningGames.length || globalBusy) return;
    if (!await confirmAction(tp('Stop {count} running server? This ends the active match for connected players.', 'Stop all {count} running servers? This ends active matches for connected players.', runningGames.length, { count: runningGames.length }), { danger: true, confirmLabel: t('Stop all') })) return;
    const targets = runningGames.map(item => item.id);
    void action('bulk-stop', async () => {
      const failures: string[] = [];
      for (const id of targets) {
        try { await window.manager.stop(id); }
        catch (error) { failures.push(`${snapshot?.games.find(item => item.id === id)?.short || id}: ${displayError(error)}`); }
      }
      if (failures.length) throw new Error(failures.join(' · '));
    }, tp('Stopped {count} server.', 'Stopped {count} servers.', targets.length, { count: targets.length }), 'global');
  }
  async function copyDiagnostics() {
    if (globalBusy || busyLocks.current.has('global')) return;
    busyLocks.current.add('global'); setBusyJobs(previous => ({ ...previous, global: 'copy-diagnostics' })); setNotice(null);
    try {
      const copied = await window.manager.copyDiagnostics();
      setNotice({ text: copied ? t('Safe summary copied. Review it before sharing.') : t('Browser preview: diagnostics copy is simulated; the clipboard was not changed.'), error: false });
    } catch { setNotice({ text: t('Could not copy diagnostics. Try again.'), error: true }); }
    finally {
      busyLocks.current.delete('global');
      setBusyJobs(previous => { const next = { ...previous }; delete next.global; return next; });
    }
  }
  async function copyConnectAddress(id: GameId, address: string) {
    if (isGameBusy(id) || busyLocks.current.has(id)) return;
    busyLocks.current.add(id); setBusyJobs(previous => ({ ...previous, [id]: 'copy-address' })); setNotice(null);
    const scope = selectedRef.current;
    try {
      const copied = await window.manager.copyConnectAddress(id, address);
      setNotice({ text: copied ? document.documentElement.dataset.demo === 'true' ? t('Demo preview: Copy simulated; the clipboard was not changed.') : t('Connect address copied to clipboard.') : t('Could not copy this address. Refresh the running server and try again.'), error: !copied, scope });
    } catch (error) { setNotice({ text: displayError(error), error: true, scope }); }
    finally {
      busyLocks.current.delete(id);
      setBusyJobs(previous => { const next = { ...previous }; delete next[id]; return next; });
    }
  }
  async function copyConnectCommand(id: GameId, command: string) {
    if (isGameBusy(id) || busyLocks.current.has(id)) return;
    busyLocks.current.add(id); setBusyJobs(previous => ({ ...previous, [id]: 'copy-address' })); setNotice(null);
    const scope = selectedRef.current;
    try {
      const copied = await window.manager.copyText(command);
      setNotice({ text: copied ? document.documentElement.dataset.demo === 'true' ? t('Demo preview: Copy simulated; the clipboard was not changed.') : t('Console connect command copied to clipboard.') : t('Could not copy to the clipboard. Try again.'), error: !copied, scope });
    } catch (error) { setNotice({ text: displayError(error), error: true, scope }); }
    finally {
      busyLocks.current.delete(id);
      setBusyJobs(previous => { const next = { ...previous }; delete next[id]; return next; });
    }
  }
  function launchControl(target: Game, onCard = false) {
    const draftPending = selectedId === target.id && ((tab === 'configuration' && (configDirty || configBusy)) || rotationPending);
    const targetBusy = gameBusyLabel(target.id);
    // BO1 needs an explicit firewall verification before any Start is offered.
    // The main process rechecks the rule immediately before spawning.
    if (onCard && target.status === 'stopped' && target.installed && (target.blockers.length || (target.id === 'bo1' && !bo1RuleReady))) return <button className="button outline-button setup-button" aria-label={t('Finish setup for {game}', { game: target.title })} onClick={event => { event.stopPropagation(); void openGame(target.id); }}><ArrowRight size={15} aria-hidden="true" /> {t('Finish setup')}</button>;
    const reason = startBlockedReason(target);
    if (target.status === 'stopping') return <button className="button stop-button" aria-label={t('Stopping {game} server', { game: target.title })} disabled><Square size={15} fill="currentColor" aria-hidden="true" /> {t('Stopping…')}</button>;
    if (target.status === 'running' || target.status === 'starting' || target.status === 'restarting') {
      return <div className="launch-running-actions">
        <button className="button stop-button" aria-label={target.status === 'starting' ? t('Cancel start for {game}', { game: target.title }) : t('Stop server for {game}', { game: target.title })} disabled={stopRequests.includes(target.id)} onClick={event => { event.stopPropagation(); void stopServer(target.id); }}><Square size={15} fill="currentColor" aria-hidden="true" /> {target.status === 'starting' ? (stopRequests.includes(target.id) ? t('Cancelling…') : t('Cancel start')) : stopRequests.includes(target.id) ? t('Stopping…') : t('Stop server')}</button>
        {!onCard && target.status === 'running' && !draftPending && <button className="button outline-button restart-action-button" aria-label={t('Restart {game} server', { game: target.title })} disabled={!!targetBusy || stopRequests.includes(target.id)} onClick={event => { event.stopPropagation(); void restartServer(target); }}><RotateCw size={15} aria-hidden="true" /> {t('Restart')}</button>}
      </div>;
    }
    return <div className="launch-start"><button className="button primary-button" aria-label={targetBusy === `start-${target.id}` ? t('Starting {game} server', { game: target.title }) : t('Start server for {game}', { game: target.title })} disabled={!!targetBusy || draftPending || !!target.engineBusy || !target.installed || !!target.blockers.length || (target.id === 'bo1' && !bo1RuleReady) || target.status !== 'stopped'} title={reason} onClick={event => { event.stopPropagation(); void action(`start-${target.id}`, () => window.manager.start(target.id), undefined, target.id); }}><Play size={16} fill="currentColor" aria-hidden="true" /> {targetBusy === `start-${target.id}` ? t('Starting…') : t('Start server')}</button>{!onCard && reason && <span className="launch-blocked-reason" role="status">{reason}</span>}</div>;
  }
  // Explains a disabled Start instead of leaving the user to guess.
  function startBlockedReason(target: Game) {
    const targetBusy = gameBusyLabel(target.id);
    if (targetBusy === `start-${target.id}`) return undefined;
    if (!target.installed) return t('{game} was not detected. Choose its game folder first.', { game: target.short });
    if (target.engineBusy) return t('Wait for the {engine} engine update to finish.', { engine: target.engine });
    if (target.blockers.length) return tp('{count} setup issue: {issue}', '{count} setup issues: {issue}', target.blockers.length, { count: target.blockers.length, issue: target.blockers[0] });
    if (target.id === 'bo1' && !bo1RuleReady) return t('Verify the BO1 public inbound UDP firewall rule on the Overview tab before starting.');
    if (selectedId === target.id && ((tab === 'configuration' && (configDirty || configBusy)) || rotationPending)) return t('Save or discard changes before starting this server.');
    if (targetBusy) return t('Wait for the current task to finish: {task}.', { task: translate(busyText(targetBusy)) });
    return undefined;
  }
  async function updateGameEngine(target: Game) {
    const id = target.id;
    if ((id !== 'cod4' && id !== 'mw2') || !target.installed || target.status !== 'stopped' || target.engineBusy || target.modBusy ||
        (id === 'mw2' && target.blockers.some(issue => issue.includes('IW4x update journal remains'))) || isGameBusy(id)) return;
    const warning = id === 'cod4'
      ? t('Install the verified Cod4R DedRun executable in the CoD4 folder? This replaces an existing DedRun only with your approval. IW3x fast files and the client are NOT updated; use the official hosting guide for those.')
      : t('Run the official IW4x launcher in update-only mode in the MW2 Steam game folder? It requires a legitimate Steam install and may replace IW4x-managed files beyond iw4x.exe. Back up custom engine files first. It will not launch the game.');
    if (!await confirmAction(t('{warning} Stop any other IW3x/IW4x game or launcher processes before continuing.', { warning }), { confirmLabel: id === 'cod4' ? t('Install DedRun') : t('Run launcher') })) return;
    void action(`engine-${id}`, () => window.manager.updateEngine(id), id === 'cod4'
      ? t('Cod4R DedRun installed. Check the IW3x hosting guide for any fast-file updates.')
      : t('IW4x launcher finished. Review readiness before starting the server.'), id);
  }
  function engineSidebarReason(target: Game) {
    if (!target.installed) return t('Choose the {game} game folder on its Overview first.', { game: target.short });
    if (target.engineBusy) return t('{engine} is being updated.', { engine: target.engine });
    if (target.modBusy) return t('Wait for the {game} Bot Warfare change to finish.', { game: target.short });
    if (target.status !== 'stopped') return t('Stop the {game} server before updating its engine.', { game: target.short });
    if (target.id === 'mw2' && target.blockers.some(issue => issue.includes('IW4x update journal remains'))) return t('Inspect and repair the interrupted IW4x update before trying again.');
    const targetBusy = gameBusyLabel(target.id);
    if (targetBusy) return t('Wait for the current task to finish: {task}.', { task: translate(busyText(targetBusy)) });
    return null;
  }
  function updatePlutonium() {
    if (!snapshot) return;
    const installing = !snapshot.plutonium.installed;
    void action('plutonium', () => window.manager.updatePlutonium(), installing ? t('Plutonium installed.') : t('Plutonium is up to date.'), 'global');
  }
  // The green "Paste key" step. The field only exists when pasting can work, so
  // when it is missing, point at the Server key panel and say why instead of doing nothing.
  function focusKeyField(id: GameId) {
    const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    const field = document.getElementById(`key-${id}`);
    if (field) {
      field.scrollIntoView({ behavior, block: 'center' });
      field.focus({ preventScroll: true });
      return;
    }
    document.getElementById(`key-panel-${id}`)?.scrollIntoView({ behavior, block: 'center' });
    setNotice({ text: t('The key cannot be pasted yet. See the Server key panel for what to fix first.'), error: true, scope: id });
  }
  function setupSteps(target: Game): SetupStep[] {
    const setup = target.setup;
    const targetBusy = isGameBusy(target.id);
    const locked = targetBusy || !!target.engineBusy || target.status !== 'stopped';
    const engineNeedsReview = target.id === 'mw2' && target.blockers.some(issue => issue.includes('IW4x update journal remains'));
    const unpinnedStable = currentBotState?.status?.channel === 'stable' && currentBotState.status.source.verified === false;
    const canInstallBots = Boolean(currentBotState?.status?.source.supported && currentBotState.status.source.installable !== false && !unpinnedStable);
    const steps: SetupStep[] = [{
      key: 'folder', title: t('Find the game'), done: setup.folder,
      detail: setup.folder ? t('Found {where}.', { where: target.pathSource === 'steam' ? t('in your Steam library') : t('in the folder you chose') }) : t('Install {game} through Steam and click Rescan, or choose the folder it is installed in.', { game: target.title }),
      action: setup.folder ? undefined : { label: t('Browse game folder'), icon: FolderOpen, disabled: targetBusy, run: () => { void action('folder', () => window.manager.chooseFolder(target.id), undefined, target.id); } },
      secondary: setup.folder ? undefined : { label: t('Rescan'), disabled: globalBusy, run: () => { void action('rescan', () => window.manager.rescanInstallations(), t('Installation scan complete.'), 'global'); } },
    }];
    if (setup.engine !== null) steps.push({
      key: 'engine', title: t('Install {engine}', { engine: target.engine }), done: setup.engine && setup.folder,
      detail: setup.engine && setup.folder ? t('{engine} was found. Optional updates are under {tool} at the bottom left; they never run automatically.', { engine: target.engine, tool: target.id === 'cod4' ? 'IW3x' : 'IW4x' }) : !setup.folder ? t('Find the {game} folder first, then use Install {tool} at the bottom left.', { game: target.title, tool: target.id === 'cod4' ? 'IW3x' : 'IW4x' }) : target.engineBusy ? t('Installing or updating {engine}…', { engine: target.engine }) : engineNeedsReview ? t('An interrupted IW4x launcher run needs manual inspection. See Server readiness below and use the official guide.') : t('Use Install {tool} at the bottom left. The official guide covers any other required files.', { tool: target.id === 'cod4' ? 'IW3x' : 'IW4x' }),
      action: setup.engine && setup.folder ? undefined : { label: t('Open setup guide'), icon: ExternalLink, disabled: targetBusy, run: () => { void action('engine-guide', () => window.manager.openEngineGuide(target.id), undefined, target.id); } },
    });
    if (setup.plutonium !== null) {
      const updating = snapshot?.plutonium.updating;
      steps.push({
        key: 'plutonium', title: t('Install Plutonium'), done: setup.plutonium,
        detail: updating ? t('Plutonium is being downloaded and updated…') : setup.plutonium ? t('Installed{updated}. botLANd checks for updates before each start.', { updated: snapshot?.plutonium.lastUpdated ? t(', last updated {date}', { date: formatDate(snapshot.plutonium.lastUpdated) }) : '' }) : !snapshot?.plutonium.available ? t('Plutonium installation is unavailable for this Windows account. Check LOCALAPPDATA and refresh server status before retrying.') : t('Plutonium runs this server. botLANd downloads it from plutonium.pw and keeps it up to date.'),
        action: setup.plutonium ? undefined : { label: updating ? t('Installing…') : t('Install Plutonium'), icon: Download, disabled: globalBusy || !!updating || !snapshot?.plutonium.available, run: updatePlutonium },
      });
    }
    if (setup.key !== null) steps.push({
      key: 'key', title: t('Add your server key'), done: setup.key,
      detail: setup.key ? (document.documentElement.dataset.demo === 'true' ? t('Sample key status set for this browser preview only.') : t('Saved securely on this PC.')) : target.keyStatus === 'unavailable' ? (target.keyReason === 'damaged' ? t('The saved key file is damaged. Use Reset key storage in the Server key panel, then paste the key again.') : target.keyReason === 'encryption-unavailable' ? t('Windows encryption is unavailable, so keys cannot be stored. See the Server key panel.') : t('The saved key cannot be read by this Windows profile. Paste the key again to replace it.')) : t('Create a free server key on the Plutonium website, then paste it here.'),
      action: setup.key ? undefined : { label: t('Paste key'), icon: KeyRound, disabled: targetBusy, run: () => focusKeyField(target.id) },
      secondary: setup.key ? undefined : { label: t('Get a key'), disabled: targetBusy, run: () => { void action('key-page', () => window.manager.openKeyPage(), undefined, target.id); } },
    });
    steps.push({
      key: 'bots', title: t('Install Bot Warfare'), done: setup.bots,
      detail: setup.bots ? t('The bot mod is installed.') : target.modBusy ? t('Installing Bot Warfare…') : currentBotState?.loading || !currentBotState ? t('Checking the official Bot Warfare release…') : currentBotState.error ? t('Release status could not be read. Retry in the Bot Warfare panel.') : unpinnedStable ? t('A newer Bot Warfare release is out; update botLANd before installing it. See the Bot Warfare panel.') : !currentBotState.status?.source.supported ? t('No verified release is available right now. See the Bot Warfare panel for details and retry when online.') : currentBotState.status.state === 'installed' ? t('The managed mod is incomplete. Reinstall the latest release to replace its files; back up any custom changes first.') : t('Adds the bots that fill your server. Downloaded from the official ineedbots release.'),
      action: setup.bots ? undefined : { label: target.modBusy ? t('Installing…') : currentBotState?.status?.state === 'installed' ? t('Reinstall Bot Warfare') : t('Install Bot Warfare'), icon: Download, disabled: locked || !setup.folder || target.modBusy || !canInstallBots, run: () => { void manageBot(target, currentBotState?.status?.state === 'installed' ? 'reinstall' : 'install'); } },
    });
    steps.push({
      key: 'config', title: t('Create the server config'), done: setup.config,
      detail: setup.config ? t('Ready. Change server name, slots and bots on the Configuration tab.') : target.configMissing ? t('Creates a ready-to-use server config with sensible bot settings.') : setup.folder ? t('The server config needs a fix. See Server readiness below.') : t('Find the game first.'),
      action: setup.config ? undefined : target.configMissing ? { label: t('Create server config'), icon: Settings2, disabled: targetBusy || !setup.folder, run: () => { void action('starter', () => window.manager.createStarterConfig(target.id), t('Server config created. You can change its settings on the Configuration tab.'), target.id); } }
        : { label: t('Open Configuration'), icon: SlidersHorizontal, disabled: !setup.folder, run: () => { void selectTab('configuration'); } },
    });
    steps.push({
      key: 'maps', title: t('Pick a mode and maps'), done: setup.maps,
      detail: setup.maps ? t('{maps} in rotation.', { maps: target.options.selectedMaps.length ? tp('{count} map selected', '{count} maps selected', target.options.selectedMaps.length, { count: target.options.selectedMaps.length }) : t('Every installed map') }) : setup.folder ? t('The saved mode or maps are not available. Choose them again.') : t('Find the game first.'),
      action: setup.maps ? undefined : { label: t('Choose maps'), icon: MapIcon, disabled: !setup.folder, run: () => { void selectTab('rotation'); } },
      secondary: setup.maps && setup.folder ? { label: t('Change'), run: () => { void selectTab('rotation'); } } : undefined,
    });
    // BO1 has no LAN mode, so its public inbound rule is required for Start.
    const wanted = target.id === 'bo1' || !target.options.lan ? 'any' : 'lan';
    const firewallDone = firewallStatus?.state === wanted && firewallStatus.managed === true;
    steps.push({
      key: 'firewall', title: t('Allow players through the firewall'), done: firewallDone, optional: target.id !== 'bo1',
      detail: !firewallStatus ? t('Checking the Windows firewall…') : firewallDone ? t('Inbound UDP {port} is allowed {scope}.', { port: firewallStatus.port, scope: wanted === 'lan' ? t('from your local network only') : t('from any address') }) : target.id === 'bo1' ? t('Black Ops always launches public; allow inbound UDP from any address before starting. Players outside your LAN also need router port forwarding. Windows asks for administrator approval.') : t('Recommended for LAN play: without it, Windows can block other PCs from joining. Windows asks for administrator approval.'),
      action: firewallDone || !firewallStatus ? undefined : { label: firewallStatus.state === 'missing' ? t('Create firewall rule') : t('Update firewall rule'), icon: ShieldCheck, disabled: targetBusy || !setup.folder, run: () => { void changeFirewall(target, true); } },
    });
    return steps;
  }

  const visibleNotice = notice && (notice.scope === undefined || notice.scope === selectedId) ? notice : null;
  const activeGameLive = game ? liveInfo[game.id] : null;
  const currentTabLabel = translate(tabs.find(item => item.id === tab)?.label || 'Overview');
  const mapFilterActive = Boolean(mapSearch.trim() || selectedMapsOnly);
  if (!snapshot) return <div className="loading-screen"><Logo /><span role="status">{t('PREPARING YOUR LOBBIES')}</span>{notice?.error ? <><p role="alert">{notice.text}</p><button className="button primary-button" onClick={() => { setNotice(null); syncSnapshot().catch(error => setNotice({ text: displayError(error), error: true })); }}>{t('Retry status check')}</button></> : <div className="loading-line" />}</div>;
  return <div className="app-shell" data-locale={locale}>
    <ConfirmHost />
    <a className="skip-link" href="#main-content">{t('Skip to content')}</a>
    <nav className="sidebar" aria-label={t('Workspace and games')}>
      <button className="brand" onClick={goHome}><Logo /><div><strong>bot<span className="brand-word-accent">LAN</span>d</strong><small>{t('SERVER MANAGER')}</small></div></button>
      <div className="nav-heading">{t('WORKSPACE')}</div>
      <button className={`nav-item ${selectedId === null ? 'active' : ''}`} aria-current={selectedId === null ? 'page' : undefined} onClick={goHome}><LayoutDashboard size={18} aria-hidden="true" /> {t('Dashboard')} <ChevronRight size={15} className="nav-chevron" aria-hidden="true" /></button>
      <div className="nav-heading game-heading">{t('DETECTED GAMES')} <span>{String(detectedGames.length).padStart(2, '0')}</span></div>
      <div className="game-nav">{detectedGames.map(entry => <button key={entry.id} data-game={entry.id} className={`nav-item game-nav-item ${selectedId === entry.id ? 'active' : ''}`} aria-current={selectedId === entry.id ? 'page' : undefined} onClick={() => { void openGame(entry.id); }}><span className={`nav-game-glyph ${entry.family}`} aria-hidden="true">{gameCodes[entry.id]}</span><span className="nav-game-label">{entry.short}<small>{entry.engine}</small></span><span className={`nav-status ${entry.status === 'running' ? 'online' : (entry.status === 'starting' || entry.status === 'stopping' || entry.status === 'restarting' || entry.blockers.length || (entry.id === 'bo1' && !bo1RuleReady)) ? 'attention' : ''}`} aria-hidden="true" /><span className="sr-only">, {statusLabel(entry, firewallFor(entry))}</span></button>)}{!detectedGames.length && <span className="nav-empty">{t('No game folders detected yet.')}</span>}</div>
      {!!activeUnavailableGames.length && <><div className="nav-heading missing-heading">{t('ACTIVE / UNAVAILABLE')} <span>{String(activeUnavailableGames.length).padStart(2, '0')}</span></div><div className="game-nav">{activeUnavailableGames.map(entry => <button key={entry.id} data-game={entry.id} className={`nav-item game-nav-item ${selectedId === entry.id ? 'active' : ''}`} aria-current={selectedId === entry.id ? 'page' : undefined} onClick={() => { void openGame(entry.id); }}><span className={`nav-game-glyph ${entry.family}`} aria-hidden="true">{gameCodes[entry.id]}</span><span className="nav-game-label">{entry.short}<small>{statusLabel(entry, firewallFor(entry))}</small></span><span className={`nav-status ${entry.status === 'running' ? 'online' : 'attention'}`} aria-hidden="true" /><span className="sr-only">, {statusLabel(entry, firewallFor(entry))}</span></button>)}</div></>}
      {!!missingGames.length && <><div className="nav-heading missing-heading">{t('NOT DETECTED')} <span>{String(missingGames.length).padStart(2, '0')}</span></div><div className="game-nav missing-nav">{missingGames.map(entry => <button key={entry.id} data-game={entry.id} className={`nav-item game-nav-item ${selectedId === entry.id ? 'active' : ''}`} aria-current={selectedId === entry.id ? 'page' : undefined} onClick={() => { void openGame(entry.id); }}><span className={`nav-game-glyph ${entry.family}`} aria-hidden="true">{gameCodes[entry.id]}</span><span className="nav-game-label">{entry.short}<small>{t('Browse to set up')}</small></span></button>)}</div></>}
      <div className="sidebar-footer">{(['cod4', 'mw2'] as const).map(id => { const target = snapshot.games.find(entry => entry.id === id); if (!target) return null; const reason = engineSidebarReason(target); const name = id === 'cod4' ? 'IW3x' : 'IW4x'; return <div key={id} className="engine-sidebar-section"><div className={id === 'cod4' ? 'footer-separator' : 'footer-separator engine-footer-divider'} /><div className="root-label"><Download size={14} aria-hidden="true" /> {name.toUpperCase()}</div><div className="engine-sidebar-item"><button className="root-button" data-engine={id} aria-label={t('{action} {engine} for {game}', { action: target.setup.engine ? t('Update') : t('Install'), engine: name, game: target.title })} aria-describedby={reason ? `engine-reason-${id}` : undefined} disabled={!!reason} title={reason || (id === 'cod4' ? t('Installs the verified Cod4R DedRun only; IW3x fast files need the official guide.') : t('Runs the official IW4x launcher in update-only mode; back up custom engine files first.'))} onClick={() => { void updateGameEngine(target); }}><Download size={14} aria-hidden="true" /> {target.engineBusy ? t('Updating…') : t('{action} {engine}', { action: target.setup.engine ? t('Update') : t('Install'), engine: name })} <ArrowRight size={13} aria-hidden="true" /></button>{reason && <span className="engine-sidebar-hint" id={`engine-reason-${id}`} role="note">{reason}</span>}</div></div>; })}<div className="footer-separator engine-footer-divider" /><div className="root-label"><Download size={14} aria-hidden="true" /> {t('PLUTONIUM')}</div><div className="root-path" title={snapshot.plutonium.error || undefined}>{snapshot.plutonium.updating ? t('Updating…') : !snapshot.plutonium.installed ? t('Not installed') : snapshot.plutonium.lastUpdated ? t('Updated {date}', { date: formatDate(snapshot.plutonium.lastUpdated) }) : t('Installed')}</div>{snapshot.plutonium.available && <button className="root-button" disabled={globalBusy || snapshot.plutonium.updating || plutoniumRunning} title={plutoniumRunning ? t('Stop the Plutonium servers (WaW, BO1, MW3, BO2) first') : t('Used by World at War, Black Ops, MW3 and Black Ops II. botLANd also checks for updates before each start.')} onClick={updatePlutonium}><Download size={14} aria-hidden="true" /> {snapshot.plutonium.installed ? t('Update Plutonium') : t('Install Plutonium')} <ArrowRight size={13} aria-hidden="true" /></button>}<div className="sidebar-version"><button type="button" className="version-link" title={t('Open botLANd Releases on GitHub')} onClick={() => { void action('releases', () => window.manager.openReleases(), undefined, 'global'); }}>{t('botLANd')}</button> <span>{t('LOCAL /')} {__APP_VERSION__}</span></div></div>
    </nav>
    <main id="main-content" ref={mainPane} className="main-pane" tabIndex={-1} aria-label={game ? t('{game} — {section}', { game: game.title, section: currentTabLabel }) : t('Dashboard')}>
      <header className="topbar"><div className="breadcrumbs"><span>{t('WORKSPACE')}</span><ChevronRight size={14} aria-hidden="true" /><strong>{game ? game.short.toUpperCase() : t('DASHBOARD')}</strong></div><div className="topbar-right">{anyBusyLabel && <BusyIndicator key={anyBusyLabel} label={anyBusyLabel} />}<span className="local-label"><span className="local-pulse" aria-hidden="true" /> {t('LOCAL MACHINE')}</span><button className="icon-button" aria-label={t('Refresh server status and rescan installations')} title={globalBusy ? t('Wait for the current task to finish') : t('Refresh server status and rescan installations')} disabled={globalBusy} onClick={refreshWorkspace}><RefreshCw size={17} aria-hidden="true" /></button></div></header>
      <div className="page-content">
        <div className="sr-only" role="status" aria-live="polite">{game ? `${game.short} server: ${statusLabel(game, firewallFor(game))}` : ''}</div>
        {game && <div className="sr-only" role="status" aria-live="polite">{t('{section} panel', { section: currentTabLabel })}</div>}
        {visibleNotice && <div className={`notice ${visibleNotice.error ? 'notice-error' : 'notice-success'}`} role={visibleNotice.error ? 'alert' : 'status'}>{visibleNotice.error ? <TriangleAlert size={17} aria-hidden="true" /> : <Check size={17} aria-hidden="true" />}<span>{visibleNotice.text}</span><button onClick={() => setNotice(null)} aria-label={t('Dismiss')}><X size={16} aria-hidden="true" /></button></div>}
        {!game ? <>
          <section className="dashboard-intro"><div><div className="eyebrow"><span className="eyebrow-line" /> {t('YOUR COMMAND CENTER')}</div><h1>{t('Make the lobby')} <em>{t('yours.')}</em></h1><p>{t('Manage the games detected on this PC. Add another game by choosing its installed folder below.')}</p></div><div className="intro-mark" aria-hidden="true"><span>{t('BL')}<span>.</span></span></div></section>
          {snapshot.games.some(entry => entry.orphan) && <section className="dashboard-orphans" role="status"><div><TriangleAlert size={18} aria-hidden="true" /><span><strong>{t('Possible unmanaged server processes')}</strong><small>{snapshot.games.filter(entry => entry.orphan).map(entry => t('{game}: {process}, UDP {port}', { game: entry.short, process: entry.orphan?.pid != null ? `PID ${entry.orphan.pid}` : t('unidentified process'), port: entry.orphan?.port ?? '' })).join(' · ')}{t('. Inspect these processes in Windows Task Manager; botLANd cannot adopt or stop them.')}</small></span></div><button className="button outline-button" disabled={globalBusy} onClick={() => { void action('rescan-orphans', () => window.manager.rescanOrphans(), t('Process scan complete.'), 'global'); }}><RefreshCw size={15} aria-hidden="true" /> {t('Rescan processes')}</button></section>}
          {snapshot.detectError && <div className="inline-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" /><span>{snapshot.detectError}</span></div>}
          {bo1OnDashboard?.installed && !bo1RuleReady && <div className="dashboard-bo1-guidance" role="status"><ShieldCheck size={18} aria-hidden="true" /><span>{t('Black Ops is public only. Before Start, open BO1’s Overview and apply a verified botLANd inbound UDP firewall rule allowing any address.')}</span><button className="inline-link" onClick={() => { void openGame('bo1'); }}>{t('Open BO1 Overview')} <ArrowRight size={14} aria-hidden="true" /></button></div>}
          <div className="stats-row"><div className="stat-card"><div className="stat-icon"><Server size={20} aria-hidden="true" /></div><div><span>{t('GAMES DETECTED')}</span><strong>{String(detectedGames.length).padStart(2, '0')} <small>/ {String(snapshot.games.length).padStart(2, '0')} {t('SUPPORTED')}</small></strong></div></div><div className="stat-card"><div className="stat-icon green"><Activity size={20} aria-hidden="true" /></div><div><span>{t('RUNNING NOW')}</span><strong>{String(running).padStart(2, '0')} <small>{running === 1 ? t('SERVER LIVE') : t('SERVERS LIVE')}</small></strong></div></div><div className="stat-card"><div className="stat-icon orange"><ShieldCheck size={20} aria-hidden="true" /></div><div><span>{t('READY TO LAUNCH')}</span><strong>{String(ready).padStart(2, '0')} <small>/ {String(detectedGames.length).padStart(2, '0')} {t('DETECTED')}</small></strong></div></div></div>
          {(!detectedGames.length || detectedGames.some(entry => entry.blockers.length)) && <section className="setup-panel"><div><span className="section-kicker">{t('SETUP CHECKLIST')}</span><h2>{detectedGames.length ? t('Finish setting up your games') : t('Set up your first lobby')}</h2><ol><li>{t('Install your games through Steam, then click Rescan installations.')}</li><li>{t('Click')} <strong>{t('Finish setup')}</strong> {t('on a game and work down its checklist. CoD4 and MW2 engine installs are in the bottom-left sidebar.')}</li><li>{t('Press Start. Your settings, maps and Bot Warfare are all managed here.')}</li></ol></div><button className="button outline-button" disabled={globalBusy} onClick={() => { void action('rescan', () => window.manager.rescanInstallations(), t('Installation scan complete.'), 'global'); }}><RefreshCw size={16} aria-hidden="true" /> {t('Rescan installations')}</button></section>}
          <div className="section-heading"><div><span className="section-kicker">{t('DETECTED ON THIS PC')}</span><h2>{t('Game servers')} <span className="heading-count">{String(dashboardGames.length).padStart(2, '0')}</span></h2></div><div className="section-actions">{readyGames.length > 1 && <button className="button outline-button" disabled={globalBusy} onClick={startAllReady}><Play size={14} fill="currentColor" aria-hidden="true" /> {t('Start all ready ({count})', { count: readyGames.length })}</button>}{running > 0 && <button className="button stop-button" disabled={globalBusy} onClick={stopAllRunning}><Square size={14} fill="currentColor" aria-hidden="true" /> {running === 1 ? t('Stop running') : t('Stop all ({count})', { count: running })}</button>}<span className="section-sub">{t('SELECT A GAME TO MANAGE ITS SERVER')} <ArrowRight size={15} aria-hidden="true" /></span></div></div>
          {!dashboardGames.length && <div className="empty-install"><FolderOpen size={27} aria-hidden="true" /><div><strong>{t('No game folders detected.')}</strong><p>{t('Install a supported game, rescan, or select a game below to browse to an existing folder. Engine, mods and config are checked before launch.')}</p></div></div>}
          {/* The card is a mouse shortcut only; MANAGE is its keyboard and screen-reader control. */}
          <div className="server-grid">{dashboardGames.map(entry => <GameCard key={entry.id} entry={entry} artRevision={artRevision[entry.id] || 0} firewall={firewallFor(entry)} update={snapshot.updates[entry.id]} liveInfo={liveInfo[entry.id]} control={launchControl(entry, true)} onOpen={openGame} />)}</div>
          {!!missingGames.length && <section className="missing-section"><div className="section-heading"><div><span className="section-kicker">{t('ADD A GAME')}</span><h2>{t('Not detected')} <span className="heading-count">{String(missingGames.length).padStart(2, '0')}</span></h2></div><span className="section-sub">{t('NO GAME FOLDER DETECTED')}</span></div><div className="missing-list">{missingGames.map(entry => <div className="missing-row" key={entry.id}><span className={`nav-game-glyph ${entry.family}`} aria-hidden="true">{gameCodes[entry.id]}</span><div><strong>{entry.title}</strong><small>{entry.engine} {t('· Choose an existing game folder to begin.')}</small></div><button className="button outline-button" disabled={isGameBusy(entry.id)} onClick={() => { void action('folder', () => window.manager.chooseFolder(entry.id), undefined, entry.id); }}><FolderOpen size={15} aria-hidden="true" /> {t('Browse folder')}</button><button className="inline-link" onClick={() => { void openGame(entry.id); }}>{t('Set up')} <ArrowRight size={14} aria-hidden="true" /></button></div>)}</div></section>}
          <section className="panel update-settings"><div className="panel-heading compact"><div><span className="section-kicker">{t('SETTINGS')}</span><h2>{t('App & update preferences')}</h2></div><div className="settings-head-actions"><button className="button outline-button" disabled={globalBusy} onClick={() => { void action('check-updates', () => window.manager.checkBotUpdates(), t('Update check finished. See per-game status below; no mods were installed.'), 'global'); }}><RefreshCw size={15} aria-hidden="true" /> {busyJobs.global === 'check-updates' ? t('Checking…') : t('Check now')}</button><button className="button outline-button" disabled={globalBusy} onClick={() => { void action('releases', () => window.manager.openReleases(), undefined, 'global'); }}><ExternalLink size={15} aria-hidden="true" /> {t('botLANd releases')}</button></div></div><label className="toggle-row"><span className={`toggle ${snapshot.updatesEnabled ? 'on' : ''}`}><input type="checkbox" role="switch" aria-label={t('Check for Bot Warfare updates automatically')} checked={snapshot.updatesEnabled} disabled={globalBusy} onChange={event => { void action('update-checks', () => window.manager.setUpdateChecks(event.target.checked), t('Automatic update checks {state}.', { state: event.target.checked ? t('enabled') : t('disabled') }), 'global'); }} /><span /></span><span><strong>{t('Check for updates automatically')}</strong><small>{snapshot.updatesEnabled ? t('On') : t('Off')} {t('· Checks never install or change game files.')}</small></span></label><label className="toggle-row"><span className={`toggle ${snapshot.minimizeToTray ? 'on' : ''}`}><input type="checkbox" role="switch" aria-label={t('Keep running in system tray when minimized or closed')} checked={Boolean(snapshot.minimizeToTray)} disabled={globalBusy} onChange={event => { void action('tray-setting', () => window.manager.setMinimizeToTray(event.target.checked), t('System tray hosting {state}.', { state: event.target.checked ? t('enabled') : t('disabled') }), 'global'); }} /><span /></span><span><strong>{t('Minimize to system tray while servers run')}</strong><small>{snapshot.minimizeToTray ? t('On') : t('Off')} {t('· Keeps servers live in the tray; use Quit in the tray menu to exit.')}</small></span></label><label className="toggle-row"><span className={`toggle ${snapshot.crashNotifications ? 'on' : ''}`}><input type="checkbox" role="switch" aria-label={t('Notify when a server exits unexpectedly')} checked={Boolean(snapshot.crashNotifications)} disabled={globalBusy} onChange={event => { void action('notify-setting', () => window.manager.setCrashNotifications(event.target.checked), t('Desktop crash notifications {state}.', { state: event.target.checked ? t('enabled') : t('disabled') }), 'global'); }} /><span /></span><span><strong>{t('Desktop crash notifications')}</strong><small>{snapshot.crashNotifications ? t('On') : t('Off')} {t('· Alerts you if a managed server exits unexpectedly while unfocused.')}</small></span></label>{LOCALES.filter(item => item.userFacing).length > 1 && <label className="locale-row"><span>{t('Interface language')}</span><select value={locale} onChange={event => { const next = event.target.value; setLocale(next); window.manager.setLocale(next).catch(() => setLocale(snapshot.locale || 'en')); }}>{LOCALES.filter(item => item.userFacing).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}<AppUpdatePanel disabled={globalBusy} /><div className="update-status-list" aria-label={t('Update check results')}>{detectedGames.map(entry => <div key={entry.id}><strong>{entry.short}</strong><span>{snapshot.updates[entry.id]?.status ? updateStatus(snapshot.updates[entry.id]!.status) : snapshot.updatesEnabled ? t('Not checked yet') : t('Checks off')}{snapshot.updates[entry.id]?.updateAvailable === true ? (snapshot.updates[entry.id]?.verified === false ? t(' · Needs botLANd update') : t(' · Update available')) : ''}</span></div>)}</div><p className="update-disclosure"><Info size={16} aria-hidden="true" /> {t('On by default: botLANd contacts api.github.com at most once every 18 hours using a standard request to look for Bot Warfare versions. No account or keys are sent. A failed check (offline or rate limited) is retried after about 10 minutes; no updates install automatically. You can turn this off here at any time.')}</p></section>
          <section className="panel diagnostics-panel"><div><span className="section-kicker">{t('SUPPORT')}</span><h2>{t('Copy diagnostics')}</h2><p>{t('Copies only the app version, platform, and per-game readiness counts. No logs, paths, addresses, keys, or config values. Review the summary before sharing it.')}</p></div><button className="button outline-button" disabled={globalBusy} onClick={copyDiagnostics}><Copy size={15} aria-hidden="true" /> {busyJobs.global === 'copy-diagnostics' ? t('Copying…') : t('Copy diagnostics')}</button></section>
          <div className="dashboard-note"><Info size={17} aria-hidden="true" /><span>{t('Only detected games appear as server cards. Preflight checks determine whether Start is available. Public players also need the game\'s UDP port opened or forwarded on their router.')}</span></div>
        </> : <>
          <div className="detail-back"><button onClick={goHome}><ArrowLeft size={16} aria-hidden="true" /> {t('ALL SERVERS')}</button><span aria-hidden="true">/</span><span>{game.short.toUpperCase()}</span></div>
          <section className={`detail-hero accent-${game.family} ${heroReady[game.id] ? 'has-image' : ''}`}><img key={heroUrl(game.id, game.gamePath)} className="detail-hero-image" src={heroUrl(game.id, game.gamePath)} alt="" decoding="async" onLoad={() => setHeroReady(previous => previous[game.id] ? previous : { ...previous, [game.id]: true })} onError={event => { event.currentTarget.hidden = true; setHeroReady(previous => previous[game.id] === false ? previous : { ...previous, [game.id]: false }); }} /><div className="detail-hero-art" aria-hidden="true"><span>{gameCodes[game.id]}</span></div><div className="detail-hero-content"><div className="eyebrow"><span className="eyebrow-line" /> {game.engine.toUpperCase()} <span className="eyebrow-divider">/</span> {t('DEDICATED SERVER')}</div><h1>{game.title}</h1><p>{game.subtitle} <span aria-hidden="true">·</span> {game.id === 'bo1' ? t('PUBLIC ONLY') : t('NEXT START: {scope}', { scope: game.options.lan ? t('LAN') : t('PUBLIC') })} {t('BOT SERVER')}</p><div className="detail-hero-bottom"><StateChip game={game} firewall={firewallFor(game)} />{snapshot.updates[game.id]?.updateAvailable === true && <span className={`bot-update-badge ${snapshot.updates[game.id]?.verified === false ? 'bot-update-pending' : ''}`}>{snapshot.updates[game.id]?.verified === false ? t('UPDATE BOTLAND FOR NEW MOD') : t('BOT WARFARE UPDATE')}</span>}<span className="hero-port"><Radio size={15} aria-hidden="true" /> {t('UDP')} {game.activePort ?? game.options.port}{game.activePort != null && game.activePort !== game.options.port ? t(' (next: {port})', { port: game.options.port }) : ''}</span><span className="hero-port"><Gamepad2 size={15} aria-hidden="true" /> {game.engine}</span>{game.status === 'running' && <UptimeClock startedAt={game.startedAt} />}{game.status === 'running' && activeGameLive?.mapname && <span className="hero-port"><MapIcon size={14} aria-hidden="true" /> {gameMapName(activeGameLive.mapname, game.id)}</span>}{game.status === 'running' && activeGameLive && activeGameLive.clients !== null && <span className="hero-port"><Users size={14} aria-hidden="true" /> {activeGameLive.clients}{activeGameLive.maxClients ? `/${activeGameLive.maxClients}` : ''}</span>}{game.installed && <VisibilitySwitch game={game} disabled={isGameBusy(game.id)} onChange={next => changeVisibility(game, next)} />}</div></div><div className="detail-hero-action">{game.installed || game.status !== 'stopped' ? launchControl(game) : <button className="button primary-button" disabled={isGameBusy(game.id)} onClick={() => { void action('folder', () => window.manager.chooseFolder(game.id), undefined, game.id); }}><FolderOpen size={16} aria-hidden="true" /> {t('Browse game folder')}</button>}</div></section>
          <nav className="detail-tabs" aria-label={t('Game sections')} role="tablist" onKeyDown={onTabKeyDown}>{tabs.map(item => { const unavailable = tabDisabled(item.id); return <button key={item.id} type="button" data-tab={item.id} role="tab" id={`tab-${item.id}`} aria-controls={`panel-${item.id}`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} className={tab === item.id ? 'selected' : ''} aria-disabled={unavailable || undefined} onClick={() => { if (!unavailable) void selectTab(item.id); }}><item.icon size={17} aria-hidden="true" />{translate(item.label)}</button>; })}</nav>
          {tab !== 'overview' && <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" hidden />}
          {tab !== 'configuration' && <div role="tabpanel" id="panel-configuration" aria-labelledby="tab-configuration" hidden />}
          {tab !== 'rotation' && <div role="tabpanel" id="panel-rotation" aria-labelledby="tab-rotation" hidden />}
          {tab !== 'console' && <div role="tabpanel" id="panel-console" aria-labelledby="tab-console" hidden />}
          {tab === 'overview' && <div className="detail-layout" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview"><div className="detail-primary"><OrphanWarning game={game} busy={globalBusy} onRescan={() => { void action('rescan-orphans', () => window.manager.rescanOrphans(), t('Process scan complete.'), 'global'); }} /><ConnectPanel key={`${game.id}-${game.startedAt || ''}`} game={game} busy={isGameBusy(game.id)} onCopy={address => { void copyConnectAddress(game.id, address); }} onCopyCommand={command => { void copyConnectCommand(game.id, command); }} /><SetupChecklist key={`setup-${game.id}`} steps={setupSteps(game)} ready={game.installed && !game.blockers.length && !game.engineBusy && (game.id !== 'bo1' || bo1RuleReady)} blockers={game.blockers} start={launchControl(game)} /><RestartPanel game={game} busy={isGameBusy(game.id)} onChange={enabled => { void action('auto-restart', () => window.manager.setAutoRestart(game.id, enabled), t('Automatic restart {state} for {game}.', { state: enabled ? t('enabled') : t('disabled'), game: game.short }), game.id); }} /><section className="panel"><div className="panel-heading"><div className="panel-icon"><ShieldCheck size={19} aria-hidden="true" /></div><div><span className="section-kicker">{t('PREFLIGHT CHECK')}</span><h2>{t('Server readiness')}</h2></div><span className={`readiness-pill ${!game.installed || game.blockers.length || game.engineBusy || (game.id === 'bo1' && !bo1RuleReady) ? 'bad' : 'good'}`}>{!game.installed ? t('GAME NOT DETECTED') : game.engineBusy ? t('ENGINE UPDATING') : game.blockers.length ? tp('{count} ISSUE', '{count} ISSUES', game.blockers.length, { count: game.blockers.length }) : game.id === 'bo1' && !bo1RuleReady ? t('FIREWALL CHECK NEEDED') : t('ALL CHECKS PASSED')}</span></div>{game.installed && !game.blockers.length && !game.engineBusy && !game.warnings.length && !firewallAdvisory && (game.id !== 'bo1' || bo1RuleReady) ? <div className="all-clear"><div><Check size={20} aria-hidden="true" /></div><div><strong>{t('Everything looks good.')}</strong><span>{t('Your files and launch dependencies are in place. Ready when you are.')}</span></div></div> : <div className="check-list">{game.engineBusy && <div className="check-item"><RefreshCw size={17} aria-hidden="true" /><span>{game.engine} {t('is updating. Wait for the update to finish before starting.')}</span></div>}{!game.installed && !game.blockers.length && <div className="check-item error"><FolderOpen size={17} aria-hidden="true" /><span>{t('No installed game folder was detected. Browse to your existing installation to continue.')}</span></div>}{game.id === 'bo1' && game.installed && !bo1RuleReady && <div className="check-item error"><TriangleAlert size={17} aria-hidden="true" /><span>{t('A verified botLANd public inbound UDP firewall rule is required before starting BO1. Apply it below.')}</span></div>}{game.blockers.map((issue, index) => <div className="check-item error" key={`b-${index}`}><TriangleAlert size={17} aria-hidden="true" /><span>{issue}</span></div>)}{game.warnings.map((issue, index) => <div className="check-item warning" key={`w-${index}`}><Info size={17} aria-hidden="true" /><span>{issue}</span></div>)}{firewallAdvisory && <div className="check-item warning"><Info size={17} aria-hidden="true" /><span>{firewallStatus?.state === 'unknown' ? t('Could not read the Windows firewall rule for UDP {port}. Use Refresh server status (top right) or apply the rule in the Windows firewall panel.', { port: game.activePort ?? game.options.port }) : `${t('No matching inbound firewall rule for UDP')} ${game.activePort ?? game.options.port}${t('. Other PCs may be blocked from joining until you apply one in the Windows firewall panel.')}`}</span></div>}{game.installed && !game.blockers.length && !game.engineBusy && <div className="check-item success"><Check size={17} aria-hidden="true" /><span>{t('Launch dependencies and config found.')}</span></div>}</div>}</section>
          {game.installed && <section className="panel"><div className="panel-heading"><div className="panel-icon"><SlidersHorizontal size={19} aria-hidden="true" /></div><div><span className="section-kicker">{t('AT A GLANCE')}</span><h2>{t('Current setup')}</h2></div><button className="text-action" onClick={() => { void selectTab('configuration'); }}>{t('EDIT SETTINGS')} <ArrowRight size={15} aria-hidden="true" /></button></div><div className="quick-grid"><div><span>{t('PLAYER SLOTS')}</span><strong>{game.config.sv_maxclients || '—'}</strong></div><div><span>{t('BOT FILL TARGET')}</span><strong>{game.config.bots_manage_fill || '—'}</strong></div><div><span>{t('MAPS SELECTED')}</span><strong>{maps ? savedMaps.length : '—'}</strong></div><div><span>{t('GAME MODE')}</span><strong>{maps?.modes.find(mode => mode.value === game.options.mode)?.label || game.options.mode.toUpperCase()}</strong></div></div></section>}</div>
          <div className="detail-secondary"><BotPanel key={`bot-${game.id}`} game={game} status={currentBotState?.status || null} loading={!!game.installed && (!currentBotState || currentBotState.loading)} error={currentBotState?.error || null} busy={isGameBusy(game.id)} updateAvailable={snapshot.updates[game.id]?.updateAvailable ?? null} onRetry={() => setBotRevision(previous => previous + 1)} onAction={operation => { void manageBot(game, operation); }} onChannel={channel => { void changeBotChannel(game, channel); }} onOpenReleases={() => { void action('releases', () => window.manager.openReleases(), undefined, 'global'); }} /><KeyPanel key={`key-${game.id}`} game={game} draft={keyDraft} busy={isGameBusy(game.id)} saving={busyJobs[game.id] === 'key-save'} onDraft={setKeyDraft} onSave={() => savePastedKey(game.id)} onReset={() => resetKeyStorage(game.id)} onRemove={() => { void confirmAction(t('Remove the saved server key? The next launch will need a key.'), { danger: true, confirmLabel: t('Remove key') }).then(confirmed => { if (confirmed) void keyAction(game.id, 'key-remove', () => window.manager.removeKey(game.id), t('Saved key removed.')); }); }} onKeyPage={() => { void action('key-page', () => window.manager.openKeyPage(), undefined, game.id); }} /><section className="panel path-panel"><div className="section-kicker">{t('INSTALLATION')}</div><h2 className="h3-style">{t('Game folder')}</h2><div className="path-display" title={game.gamePath}><FolderOpen size={18} aria-hidden="true" /><span>{game.gamePath || t('Not detected')}</span></div><p className="path-source">{game.pathSource === 'steam' ? t('Detected in your Steam library') : game.pathSource === 'manual' ? t('Selected manually') : t('No folder selected')}</p>{game.detectedPath && game.detectedPath !== game.gamePath && <button className="inline-link detected-folder" disabled={isGameBusy(game.id) || game.status !== 'stopped'} onClick={() => { void action('detected-folder', () => window.manager.useDetectedFolder(game.id), t('Now using the folder detected in your Steam library.'), game.id); }}>{t('Use detected folder')} <FolderOpen size={13} aria-hidden="true" /></button>}<button className="outline-button full-width" disabled={isGameBusy(game.id)} onClick={() => { void action('folder', () => window.manager.chooseFolder(game.id), undefined, game.id); }}><FolderOpen size={16} aria-hidden="true" /> {t('Browse game folder')}</button><button className="inline-link engine-link" disabled={isGameBusy(game.id)} onClick={() => { void action('engine-guide', () => window.manager.openEngineGuide(game.id), undefined, game.id); }}>{game.engine} {t('setup guide')} <ExternalLink size={14} aria-hidden="true" /></button><div className="panel-divider" /><div className="section-kicker">{t('CONFIG FILE')}</div><div className="path-display smaller" title={game.configPath}><Settings2 size={17} aria-hidden="true" /><span>{game.configPath || t('Not found')}</span></div>{game.installed && game.configMissing && <button className="outline-button full-width" disabled={isGameBusy(game.id)} onClick={() => { void action('starter', () => window.manager.createStarterConfig(game.id), t('Server config created. You can change its settings on the Configuration tab.'), game.id); }}><Settings2 size={16} aria-hidden="true" /> {t('Create server config')}</button>}<div className="path-inline-actions"><button className="inline-link" disabled={isGameBusy(game.id) || !game.installed || !!game.configMissing} onClick={() => { void action('open', () => window.manager.openConfig(game.id), undefined, game.id); }}>{t('Open original config')} <ExternalLink size={14} aria-hidden="true" /></button>{game.installed && <button className="inline-link" disabled={isGameBusy(game.id)} onClick={() => { void window.manager.revealDocument(game.id, 'base').catch(error => setNotice({ text: displayError(error), error: true, scope: game.id })); }}>{t('Show in Explorer')} <FolderOpen size={14} aria-hidden="true" /></button>}</div>{game.installed && <><div className="panel-divider" /><div className="section-kicker">{t('WINDOWS FIREWALL')}</div><FirewallPanel game={game} status={firewallStatus} busy={isGameBusy(game.id)} onApply={() => { void changeFirewall(game, true); }} onRemove={() => { void changeFirewall(game, false); }} /></>}<div className="panel-divider" /><details className="artwork-disclosure"><summary>{t('Customize game artwork')}</summary><p className="artwork-note">{t('Loaded from your local Steam library cache. Custom images stay on this PC.')}</p><div className="artwork-actions"><button onClick={() => { void changeArtwork(game.id, 'cover'); }} disabled={isGameBusy(game.id)}>{t('Change card image')}</button><button onClick={() => { void changeArtwork(game.id, 'hero'); }} disabled={isGameBusy(game.id)}>{t('Change header')}</button><button onClick={() => { void restoreArtwork(game.id, 'cover'); }} disabled={isGameBusy(game.id)}>{t('Steam card image')}</button><button onClick={() => { void restoreArtwork(game.id, 'hero'); }} disabled={isGameBusy(game.id)}>{t('Steam header')}</button></div></details></section><section className="panel activity-panel"><div className="panel-heading compact"><div><span className="section-kicker">{t('RECENT ACTIVITY')}</span><h2 className="h3-style">{t('Server output')}</h2></div><button className="text-action" onClick={() => { void selectTab('console'); }}>{t('VIEW ALL')} <ArrowRight size={15} aria-hidden="true" /></button></div><RecentActivity id={game.id} /></section></div></div>}
          {tab === 'configuration' && <>{!game.installed && <div className="config-notice error" role="alert">{t('The game folder is unavailable. Your unsaved edits are still here; restore the folder before saving, or leave this tab to discard them.')}</div>}<ConfigWorkspace key={game.id} game={game} maps={maps} refreshRevision={refreshRevision} onDirtyChange={setConfigDirty} onBusyChange={setConfigBusy} /></>}
          {tab === 'rotation' && <div className="settings-layout" role="tabpanel" id="panel-rotation" aria-labelledby="tab-rotation"><div className="panel rotation-panel"><div className="panel-heading"><div className="panel-icon"><MapIcon size={19} aria-hidden="true" /></div><div><span className="section-kicker">{t('THE NEXT MATCH')}</span><h2>{t('Maps & modes')}</h2></div></div><p className="panel-description">{t('Only maps found in this installation are listed. A fresh rotation is written when the server starts.')}</p>{rotationPathConflict && <div className="config-path-warning rotation-path-warning" role="alert"><TriangleAlert size={17} aria-hidden="true" /><div><strong>{t('Game folder changed while you were editing.')}</strong><p>{t('This draft belongs to the previous folder. Saving is blocked until you discard it or restore that folder.')}</p><button className="outline-button" disabled={isGameBusy(game.id) || !maps || mapLoading} onClick={resetRotationDrafts}>{t('Discard draft and use new folder')}</button></div></div>}{!game.installed && <div className="config-notice error" role="alert">{t('The game folder is unavailable. Your unsaved rotation is preserved; restore the folder before saving, or leave this tab to discard it.')}</div>}{game.installed && mapError && <div className="config-notice error map-scan-error" role="alert"><span>{t('Could not scan maps:')} {mapError} {t('Previous map results cannot be used to save.')}</span><button className="button outline-button" onClick={() => setRefreshRevision(previous => previous + 1)}>{t('Retry map scan')}</button></div>}{!!missingDraftMaps.length && <div className="config-notice error" role="alert"><TriangleAlert size={16} aria-hidden="true" /> {tp('{count} selected map disappeared after the rescan. Clear or reselect maps before saving.', '{count} selected maps disappeared after the rescan. Clear or reselect maps before saving.', missingDraftMaps.length, { count: missingDraftMaps.length })}</div>}{(missingMaps.length > 0 || missingMode) && <div className="config-notice error" role="alert"><TriangleAlert size={16} aria-hidden="true" /> {missingMaps.length > 0 ? `${tp('{count} saved map no longer installed. ', '{count} saved maps no longer installed. ', missingMaps.length, { count: missingMaps.length })}` : ''}{missingMode ? t('The saved game mode is unavailable. ') : ''}{t('Save updated launch options before starting.')}</div>}<div className="rotation-controls"><label className="form-field"><span>{t('Game mode')}</span><small>{t('Available modes for this game')}</small><select value={modeDraft} disabled={mapLoading || !maps || busyJobs[game.id] === 'rotation' || rotationPathConflict} onChange={event => setModeDraft(event.target.value)}>{maps?.modes?.length ? maps.modes.map(mode => <option key={mode.value} value={mode.value}>{mode.label}</option>) : <option value={modeDraft}>{modeDraft}</option>}</select></label><label className="form-field"><span>{t('UDP port')}</span><small>{t('Use a unique port for simultaneous servers')}</small><input ref={portInput} type="number" min="1024" max="65535" value={portDraft} disabled={mapLoading || !maps || busyJobs[game.id] === 'rotation' || rotationPathConflict} aria-invalid={!portValid} aria-describedby={!portValid ? `port-error-${game.id}` : portConflictGame ? `port-conflict-${game.id}` : undefined} onChange={event => setPortDraft(event.target.value)} /></label>{!portValid && <p className="field-error" id={`port-error-${game.id}`}>{t('UDP port must be a whole number between 1024 and 65535.')}</p>}{portConflictGame && <p className="field-warning" id={`port-conflict-${game.id}`} role="status"><TriangleAlert size={14} aria-hidden="true" /> {t('UDP {port} is also assigned to {game}. Pick a different port to run both servers at the same time.', { port: portText, game: portConflictGame.short })}</p>}</div><label className="toggle-row"><span className={`toggle ${shuffleDraft ? 'on' : ''}`}><input type="checkbox" role="switch" aria-label={t('Shuffle maps on every launch')} checked={shuffleDraft} disabled={mapLoading || !maps || busyJobs[game.id] === 'rotation' || rotationPathConflict} onChange={event => setShuffleDraft(event.target.checked)} /><span /></span><span><strong>{t('Shuffle on every launch')}</strong><small>{shuffleDraft ? t('Maps are played in a new random order each time.') : t('Maps follow the alphabetical list order below.')}</small></span></label><div className="map-heading"><div><span className="section-kicker">{t('MAP POOL')}</span><h3 id="map-pool-heading">{mapLoading ? t('Scanning maps…') : t('{selected} / {total} maps selected', { selected: mapSelection.length, total: maps?.maps.length ?? 0 })}</h3></div><div className="map-tools"><button disabled={mapLoading || !maps || busyJobs[game.id] === 'rotation' || rotationPathConflict} onClick={selectShownMaps}>{mapFilterActive ? t('SELECT SHOWN ({count})', { count: visibleMaps.length }) : t('SELECT ALL')}</button><button disabled={mapLoading || !maps || busyJobs[game.id] === 'rotation' || rotationPathConflict} onClick={clearShownMaps}>{mapFilterActive ? t('CLEAR SHOWN') : t('CLEAR')}</button><button type="button" className={selectedMapsOnly ? 'active' : ''} aria-pressed={selectedMapsOnly} disabled={mapLoading || !maps || busyJobs[game.id] === 'rotation' || rotationPathConflict} onClick={() => setSelectedMapsOnly(previous => !previous)}>{t('SELECTED ONLY')}</button></div></div><span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{mapLoading ? t('Scanning installed maps.') : maps ? t('Map scan complete. {count} maps found.', { count: maps.maps.length }) : ''}</span><div className="map-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label={t('Find a map')} placeholder={t('Find a map by name or code…')} value={mapSearch} onChange={event => setMapSearch(event.target.value)} /></div><div ref={mapGroup} className="map-grid" role="group" aria-labelledby="map-pool-heading" tabIndex={-1}>{visibleMaps.map(map => <button key={map} type="button" disabled={mapLoading || !maps || busyJobs[game.id] === 'rotation' || rotationPathConflict} aria-pressed={mapSelection.includes(map)} className={`map-option ${mapSelection.includes(map) ? 'chosen' : ''}`} onClick={() => toggleMap(map)}><span className="map-check" aria-hidden="true">{mapSelection.includes(map) && <Check size={13} />}</span><span><strong>{gameMapName(map, game.id)}</strong><small>{map}</small></span></button>)}{!visibleMaps.length && <div className="map-empty">{mapLoading ? t('Looking for installed maps…') : mapSearch.trim() ? t('No installed maps match “{query}”.', { query: mapSearch.trim() }) : selectedMapsOnly ? t('No maps are selected yet.') : mapError ? t('Map scan failed. Retry above to load installed maps.') : t('No installed multiplayer maps were found. Check your game folder.')}</div>}</div><div className="form-footer"><div><Info size={17} aria-hidden="true" /> {t('Your rotation is generated at launch.')}{maps && maps.maps.length > 0 && maps.maps.every(map => mapSelection.includes(map)) ? t(' With every map selected, maps you install later are included too.') : ''}</div><div className="form-footer-actions">{rotationPending && <button className="outline-button" disabled={isGameBusy(game.id)} onClick={resetRotationDrafts}>{t('Discard changes')}</button>}<button className="button primary-button" disabled={isGameBusy(game.id) || !game.installed || !maps || mapLoading || rotationPathConflict || !portValid || !!missingDraftMaps.length || !(rotationDirty || missingMaps.length > 0 || missingMode)} title={rotationDirty || missingMaps.length > 0 || missingMode ? undefined : t('No unsaved changes')} onClick={saveRotation}><Save size={16} aria-hidden="true" /> {busyJobs[game.id] === 'rotation' ? t('Saving…') : t('Save launch options')}</button></div></div></div><aside className="settings-aside"><div className="panel"><div className="panel-icon featured"><ListFilter size={20} aria-hidden="true" /></div><h3>{t('Built for this game.')}</h3><p>{t('Map availability and rotation syntax differ between engines. botLANd uses this title’s own map format and skips anything missing from your installation.')}</p><div className="rotation-summary"><span>{t('ROTATION ENGINE')}</span><strong>{game.engine}</strong><span>{t('OUTPUT')}</span><strong>{game.id === 'mw3' ? t('DSR + map rotation') : game.id === 'bo2' ? t('ExecGTS + map rotation') : t('Map rotation config')}</strong></div></div><div className="aside-tip"><Info size={18} aria-hidden="true" /><p>{t('A different port lets you run multiple servers at once. After changing it, update the Windows firewall rule on the')} <button className="inline-link" onClick={() => { void selectTab('overview'); }}>{t('Overview tab')}</button>.</p></div></aside></div>}
          {tab === 'console' && <ConsolePanel game={game} />}
        </>}
      </div>
      <footer className="app-footer"><span>{t('botLANd SERVER MANAGER')}</span><span>{t('LOCAL CONTROL. YOUR SERVERS. YOUR RULES.')}</span></footer>
    </main>
  </div>;
}
