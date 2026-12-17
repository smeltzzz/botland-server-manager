import { memo, useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Radio, TriangleAlert, Users } from 'lucide-react';
import type { BotUpdate, FirewallStatus, Game, GameId, ServerLiveInfo } from '../types';
import { t } from '../i18n';
import { gameMapName } from '../mapNames';
import { StateChip, UptimeClock, artworkUrl, artworkVersion, gameCodes, gameNumbers } from './LiveIndicators';

interface GameCardProps {
  entry: Game;
  artRevision: number;
  firewall?: FirewallStatus | null;
  update?: BotUpdate;
  liveInfo?: ServerLiveInfo | null;
  control: ReactNode;
  onOpen: (id: GameId) => void;
}

// Owns its own cover/logo load flags so artwork decode events never re-render
// the whole App tree or sibling server cards.
export const GameCard = memo(function GameCard({
  entry, artRevision, firewall, update, liveInfo, control, onOpen,
}: GameCardProps) {
  const version = artworkVersion(entry.gamePath, artRevision);
  const coverSrc = artworkUrl(entry.id, 'cover', version);
  const logoSrc = artworkUrl(entry.id, 'logo', version);
  const [coverReady, setCoverReady] = useState(false);
  const [logoReady, setLogoReady] = useState(false);

  useEffect(() => {
    setCoverReady(false);
    setLogoReady(false);
  }, [coverSrc, logoSrc]);

  const unverifiedUpdate = update?.updateAvailable === true && update.verified === false;
  const verifiedUpdate = update?.updateAvailable === true && update.verified !== false;

  return (
    <div className={`server-card accent-${entry.family}`} onClick={() => onOpen(entry.id)}>
      <div className={`card-art ${coverReady ? 'has-image' : ''} ${coverReady && logoReady ? 'has-logo' : ''}`}>
        <img
          key={coverSrc}
          className="card-art-image"
          src={coverSrc}
          alt=""
          decoding="async"
          onLoad={() => setCoverReady(true)}
          onError={event => { event.currentTarget.hidden = true; setCoverReady(false); }}
        />
        <div className="card-grid-pattern" />
        <div className="card-ring ring-a" />
        <div className="card-ring ring-b" />
        <span className="card-art-number" aria-hidden="true">{gameNumbers[entry.id]}</span>
        <img
          key={logoSrc}
          className="card-logo"
          src={logoSrc}
          alt=""
          decoding="async"
          onLoad={() => setLogoReady(true)}
          onError={event => { event.currentTarget.hidden = true; setLogoReady(false); }}
        />
        <span className="card-art-code" aria-hidden="true">{gameCodes[entry.id]}</span>
      </div>
      <div className="server-card-body">
        <div className="card-topline">
          <span>{entry.engine.toUpperCase()}</span>
          <span className={`card-visibility ${entry.id === 'bo1' || !entry.options.lan ? 'public' : ''}`}>
            {entry.id === 'bo1' ? t('PUBLIC ONLY') : t('NEXT: {scope}', { scope: entry.options.lan ? t('LAN') : t('PUBLIC') })}
          </span>
          <StateChip game={entry} firewall={firewall} />
        </div>
        <h3>{entry.title}</h3>
        {verifiedUpdate && <span className="bot-update-badge card-bot-badge">{t('BOT WARFARE UPDATE')}</span>}
        {unverifiedUpdate && <span className="bot-update-badge card-bot-badge bot-update-pending">{t('UPDATE BOTLAND FOR NEW MOD')}</span>}
        <p>
          {entry.subtitle} <span className="dot-separator" aria-hidden="true">·</span> {t('UDP')} {entry.activePort ?? entry.options.port}
          {entry.activePort != null && entry.activePort !== entry.options.port ? t(' (next: {port})', { port: entry.options.port }) : ''}
        </p>
        {entry.status === 'running' && (
          <div className="card-live-meta">
            <UptimeClock startedAt={entry.startedAt} />
            {liveInfo?.mapname && <span className="live-stat"><Radio size={12} aria-hidden="true" /> {gameMapName(liveInfo.mapname, entry.id)}</span>}
            {liveInfo && liveInfo.clients !== null && (
              <span className="live-stat"><Users size={12} aria-hidden="true" /> {liveInfo.clients}{liveInfo.maxClients ? `/${liveInfo.maxClients}` : ''}</span>
            )}
          </div>
        )}
        {entry.orphan && (
          <span className="card-orphan">
            <TriangleAlert size={13} aria-hidden="true" /> {t('Possible unmanaged')}{' '}
            {entry.orphan.pid != null ? `PID ${entry.orphan.pid}` : t('process on UDP {port}', { port: entry.orphan.port })}
          </span>
        )}
        <div className="card-actions">
          {control}
          <button
            className="card-open"
            aria-label={t('Manage {game}', { game: entry.title })}
            onClick={event => { event.stopPropagation(); onOpen(entry.id); }}
          >
            {t('MANAGE')} <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
});
