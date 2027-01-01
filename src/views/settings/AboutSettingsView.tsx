import React from 'react';
import { errorMessage, openExternalUrl } from '../../api/ipc';
import { Activity, AlertTriangle, Music, HeartHandshake, ExternalLink } from '../../components/ui/icons';
import { Badge, Button, Callout, SettingRow, SettingsGroup } from '../../components/ui';
import type { Translations } from '../../i18n';
import type { BuildInfo } from '../../types/updates';
import { fmt } from '../../utils/fmt';
import { usePlatformCapabilities } from '../../utils/platform';
import { DiagnosticsSection } from './DiagnosticsSection';
import { SettingsPage } from './SettingsPage';

const PLATFORM_NAMES: Partial<Record<string, string>> = { windows: 'Windows', macos: 'macOS' };

export interface AboutSettingsViewProps {
  appIconStyle: 'lineout' | 'classic';
  appVersion: string;
  buildInfo: BuildInfo | null;
  loc: Translations;
  onOpenHealthCheck: () => void;
  showMessage?: (msg: string, isError?: boolean) => void;
}

export const AboutSettingsView: React.FC<AboutSettingsViewProps> = ({
  appIconStyle,
  appVersion,
  buildInfo,
  loc,
  onOpenHealthCheck,
  showMessage,
}) => {
  const caps = usePlatformCapabilities();
  const handleOpenExternalUrl = async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch (e: unknown) {
      showMessage?.(fmt(loc.notifications.openLinkError, errorMessage(e)), true);
    }
  };

  const creatorLinks = [
    {
      icon: <Music size={18} />,
      title: loc.settings.aboutBandcampTitle,
      badge: 'Bandcamp',
      desc: loc.settings.aboutBandcampDesc,
      button: loc.settings.aboutBandcampBtn,
      url: 'https://dasletztekemonomimi.bandcamp.com/track/skrzyd-a-bia-e',
    },
    {
      icon: <HeartHandshake size={18} />,
      title: loc.settings.aboutSortaTitle,
      badge: 'AuDHD',
      desc: loc.settings.aboutSortaDesc,
      button: loc.settings.aboutSortaBtn,
      url: 'https://sortaofficial.lovable.app/',
    },
  ];
  const techCards = [
    { label: loc.settings.aboutAudioEngine, value: `GStreamer + ${caps.audio_backend_label}`, desc: loc.settings.aboutAudioEngineDesc },
    { label: loc.settings.aboutDsp, value: 'SoundTouch & Rubber Band', desc: loc.settings.aboutDspDesc },
    { label: loc.settings.aboutLibrary, value: 'SQLite (sqlx) + Cover Art Archive', desc: loc.settings.aboutLibraryDesc },
    { label: loc.settings.aboutLicense, value: 'GPL-3.0-or-later', desc: loc.settings.aboutLicenseDesc },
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
          {__APP_AUTHOR__}
          <span className="mt-1 block text-xs leading-normal text-fg-muted">
            {PLATFORM_NAMES[caps.platform] ?? 'Linux'} High-Fidelity DSP &amp; {caps.audio_backend_label} Audio Engine • Extensible foobar2000-like flexibility, anime aesthetics &amp;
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
      <DiagnosticsSection loc={loc} showMessage={showMessage} />

      <SettingsGroup label={loc.settings.group.links}>
        {creatorLinks.map((link) => (
          <SettingRow
            key={link.url}
            compact
            icon={link.icon}
            title={
              <span className="flex flex-wrap items-center gap-2">
                {link.title}
                <Badge>{link.badge}</Badge>
              </span>
            }
            description={link.desc}
            control={
              <Button size="sm" onClick={() => void handleOpenExternalUrl(link.url)}>
                <ExternalLink />
                {link.button}
              </Button>
            }
          />
        ))}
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
            control={<span className="font-mono text-xs font-semibold text-fg">{card.value}</span>}
          />
        ))}
      </SettingsGroup>
    </SettingsPage>
  );
};
