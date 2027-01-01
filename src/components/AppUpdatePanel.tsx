import { useState } from 'react';
import { Check, Download, RefreshCw, TriangleAlert } from 'lucide-react';
import type { AppUpdateStatus } from '../types';
import { confirmAction } from '../confirm';
import { t } from '../i18n';

function errorText(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^Error invoking remote method '[^']+': Error: /, '');
}

function statusMessage(status: AppUpdateStatus | null) {
  if (!status) return t('Check manually for botLANd updates. Nothing is downloaded until you approve it.');
  const version = status.latestVersion || status.currentVersion;
  switch (status.status) {
    case 'checking': return t('Checking GitHub for a newer botLANd release…');
    case 'current': return t('botLANd {version} is up to date.', { version: status.currentVersion });
    case 'available': return t('botLANd {version} is available. Approve the download to continue.', { version });
    case 'downloading': return status.progress
      ? t('Downloading botLANd {version}: {received} of {total} bytes…', { version, received: status.progress.received, total: status.progress.total })
      : t('Downloading and verifying botLANd {version}…', { version });
    case 'ready': return t('The verified installer is ready. botLANd will close so it can finish.');
    case 'launched': return t('The installer has started. Finish the update in Windows.');
    case 'unavailable': return status.error || t('In-app updates require the installed Windows app.');
    case 'error': return status.error || t('The app update check failed.');
    default: return t('Check manually for botLANd updates. Nothing is downloaded until you approve it.');
  }
}

export default function AppUpdatePanel({ disabled = false }: { disabled?: boolean }) {
  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [busy, setBusy] = useState<'check' | 'install' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currentVersion = status?.currentVersion || __APP_VERSION__;

  async function check() {
    if (disabled || busy) return;
    setBusy('check');
    setError(null);
    try { setStatus(await window.manager.checkAppUpdate()); }
    catch (cause) { setStatus(null); setError(errorText(cause)); }
    finally { setBusy(null); }
  }

  async function install() {
    if (disabled || busy || status?.status !== 'available') return;
    const confirmed = await confirmAction(t('Install botLANd {version}? Save any unsaved edits first. Any running servers will be stopped, and botLANd will close so the installer can finish.', { version: status.latestVersion || currentVersion }), {
      danger: true, confirmLabel: t('Download & install'),
    });
    if (!confirmed) return;
    setBusy('install');
    setError(null);
    try { setStatus(await window.manager.installAppUpdate(true)); }
    catch (cause) { setStatus(null); setError(errorText(cause)); }
    finally { setBusy(null); }
  }

  const message = error || status?.error || statusMessage(status);
  return <section className="app-update-panel" aria-label={t('botLANd application updates')} data-app-update>
    <div className="app-update-heading">
      <div><span className="section-kicker">{t('BOTLAND APPLICATION')}</span><strong>{t('Installed version: {version}', { version: currentVersion })}</strong></div>
      <div className="settings-head-actions">
        <button type="button" className="button outline-button" disabled={disabled || !!busy || ['downloading', 'launched'].includes(status?.status || '')} onClick={() => { void check(); }}>
          <RefreshCw size={15} aria-hidden="true" /> {busy === 'check' ? t('Checking…') : t('Check for app updates')}
        </button>
        {status?.status === 'available' && <button type="button" className="button primary-button" disabled={disabled || !!busy} onClick={() => { void install(); }}>
          <Download size={15} aria-hidden="true" /> {busy === 'install' ? t('Preparing…') : t('Download & install')}
        </button>}
      </div>
    </div>
    <p className="update-disclosure" role="status" aria-live="polite">{status?.status === 'current' || status?.status === 'launched' ? <Check size={16} aria-hidden="true" /> : status?.status === 'error' ? <TriangleAlert size={16} aria-hidden="true" /> : null}{message}</p>
    {error && <span className="sr-only" role="alert">{error}</span>}
  </section>;
}
