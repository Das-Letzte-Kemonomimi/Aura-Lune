import React from 'react';
import { openExternalUrl } from '../../api/ipc';
import { Activity, AlertTriangle, Music, HeartHandshake, ExternalLink } from '../../components/ui/icons';
import { Badge, Button, Callout, SettingRow, SettingsGroup, type ToneOrNeutral } from '../../components/ui';
import { textTones } from '../../components/ui/tones';
import { type Language, type Translations } from '../../i18n';
import type { BuildInfo } from '../../types/updates';
import { cn } from '../../utils/cn';
import { usePlatformCapabilities } from '../../utils/platform';
import rawReleases from '../../data/changelog.json';
import { DiagnosticsSection } from './DiagnosticsSection';
import { SettingsPage } from './SettingsPage';

const DEFAULT_AUTHOR = 'Das Letzte Kemonomimi & Kamuri';

/** Byline for the running version, read from the changelog (the single source of truth for credits). */
const resolveAuthor = (version: string): string => {
  const releases: { version: string; author?: string }[] = rawReleases;
  const release = releases.find((r) => r.version === version) ?? releases[0];
  return release?.author || DEFAULT_AUTHOR;
};

export interface AboutSettingsViewProps {
  appIconStyle: 'lineout' | 'classic';
  appVersion: string;
  buildInfo: BuildInfo | null;
  language: Language;
  loc: Translations;
  onOpenHealthCheck: () => void;
  showMessage?: (msg: string, isError?: boolean) => void;
}

export const AboutSettingsView: React.FC<AboutSettingsViewProps> = ({
  appIconStyle,
  appVersion,
  buildInfo,
  language: _language,
  loc,
  onOpenHealthCheck,
  showMessage,
}) => {
  const caps = usePlatformCapabilities();
  const handleOpenExternalUrl = async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch {
      window.open(url, '_blank');
    }
  };

  const platformLabel = caps.platform === 'windows' ? 'Windows' : caps.platform === 'macos' ? 'macOS' : 'Linux';
  const techCards: { label: string; value: string; desc: string; tone: ToneOrNeutral }[] = [
    { label: loc.settings.aboutAudioEngine, value: `GStreamer + ${caps.audio_backend_label}`, desc: loc.settings.aboutAudioEngineDesc, tone: 'neutral' },
    { label: loc.settings.aboutDsp, value: 'SoundTouch & Rubber Band', desc: loc.settings.aboutDspDesc, tone: 'cyan' },
    { label: loc.settings.aboutLibrary, value: 'SQLite (sqlx) + Cover Art Archive', desc: loc.settings.aboutLibraryDesc, tone: 'purple' },
    { label: loc.settings.aboutLicense, value: 'GPL-3.0-or-later', desc: loc.settings.aboutLicenseDesc, tone: 'green' },
  ];

  return (
    <SettingsPage
      title={
        <span className="flex flex-wrap items-center gap-2">
          Auralune
          <Badge mono>v{appVersion}</Badge>
        </span>
      }
      icon={
        <img
          src={appIconStyle === 'classic' ? '/icon_classic.png' : '/icon_lineout.png'}
          alt="Auralune Logo"
          className="size-8 object-contain"
        />
      }
      description={
        <>
          {loc.settings.version} {appVersion}
          {buildInfo ? ` (${buildInfo.channel} • ${buildInfo.commit_short})` : ''} • {loc.settings.author}:{' '}
          {resolveAuthor(appVersion)}
          <span className="mt-1 block text-xs leading-normal text-fg-muted">
            {platformLabel} High-Fidelity DSP &amp; {caps.audio_backend_label} Audio Engine • Extensible foobar2000-like flexibility, anime aesthetics &amp;
            real-time pitch/tempo modulation.
          </span>
        </>
      }
      actions={
        <Button onClick={onOpenHealthCheck}>
          <Activity />
          {loc.healthCheck.title}
        </Button>
      }
    >
      {/* Diagnostics & crash logs */}
      <DiagnosticsSection loc={loc} showMessage={showMessage} />

      {/* Creator links: Bandcamp & the Sorta app for AuDHD / ADHD */}
      <SettingsGroup label={loc.settings.group.links}>
        <SettingRow
          compact
          icon={<Music size={18} />}
          title={
            <span className="flex flex-wrap items-center gap-2">
              {loc.settings.aboutBandcampTitle}
              <Badge tone="purple">Bandcamp</Badge>
            </span>
          }
          description={loc.settings.aboutBandcampDesc}
          control={
            <Button
              size="sm"
              onClick={() => handleOpenExternalUrl('https://dasletztekemonomimi.bandcamp.com/track/skrzyd-a-bia-e')}
            >
              <ExternalLink />
              {loc.settings.aboutBandcampBtn}
            </Button>
          }
        />
        <SettingRow
          compact
          icon={<HeartHandshake size={18} />}
          title={
            <span className="flex flex-wrap items-center gap-2">
              {loc.settings.aboutSortaTitle}
              <Badge tone="cyan">AuDHD</Badge>
            </span>
          }
          description={loc.settings.aboutSortaDesc}
          control={
            <Button size="sm" onClick={() => handleOpenExternalUrl('https://sortaofficial.lovable.app/')}>
              <ExternalLink />
              {loc.settings.aboutSortaBtn}
            </Button>
          }
        />
      </SettingsGroup>

      {/* No warranty, right under the links: the long text is set small */}
      <Callout tone="amber" icon={<AlertTriangle size={18} />}>
        <h4 className="mb-1 text-md font-extrabold text-accent-amber">{loc.settings.disclaimerTitle}</h4>
        <p className="text-xs leading-normal text-fg-muted">{loc.settings.disclaimerBody}</p>
      </Callout>

      <SettingsGroup label={loc.settings.group.builtWith}>
        {techCards.map((card) => (
          <SettingRow
            key={card.label}
            compact
            title={card.label}
            description={card.desc}
            control={
              <span className={cn('font-mono text-xs font-semibold', card.tone === 'neutral' ? 'text-fg' : textTones[card.tone])}>
                {card.value}
              </span>
            }
          />
        ))}
      </SettingsGroup>
    </SettingsPage>
  );
};
