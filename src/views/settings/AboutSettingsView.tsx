import React from 'react';
import { errorMessage, openExternalUrl } from '../../api/ipc';
import { AlertTriangle, Music, HeartHandshake, ExternalLink } from '../../components/ui/icons';
import { Button, Callout, SettingRow, SettingsGroup } from '../../components/ui';
import type { Translations } from '../../i18n';
import type { BuildInfo } from '../../types/updates';
import { fmt } from '../../utils/fmt';
import { usePlatformCapabilities } from '../../utils/platform';
import { DiagnosticsSection } from './DiagnosticsSection';
import { HealthCheckButton } from './HealthCheckButton';
import { SettingsPage } from './SettingsPage';

export interface AboutSettingsViewProps {
  appIconStyle: 'lineout' | 'classic';
  appVersion: string;
  buildInfo: BuildInfo | null;
  loc: Translations;
  showMessage?: (msg: string, isError?: boolean) => void;
}

export const AboutSettingsView: React.FC<AboutSettingsViewProps> = ({
  appIconStyle,
  appVersion,
  buildInfo,
  loc,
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
      icon: <Music size={20} />,
      title: loc.settings.aboutBandcampTitle,
      desc: loc.settings.aboutBandcampDesc,
      button: loc.settings.aboutBandcampBtn,
      url: 'https://dasletztekemonomimi.bandcamp.com/track/skrzyd-a-bia-e',
    },
    {
      icon: <HeartHandshake size={20} />,
      title: loc.settings.aboutSortaTitle,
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
      title="Auralune"
      icon={
        <img
          src={appIconStyle === 'classic' ? '/icon_classic.png' : '/icon_lineout.png'}
          alt=""
          className="size-8 object-contain"
        />
      }
      description={[
        `${loc.settings.version} ${appVersion}`,
        buildInfo && (buildInfo.channel === 'dev' ? loc.updates.channelDev : loc.updates.channelStable),
        buildInfo?.commit_short,
        `${loc.settings.author}: ${__APP_AUTHOR__}`,
      ].filter(Boolean).join(' · ')}
      actions={<HealthCheckButton loc={loc} />}
    >
      <DiagnosticsSection loc={loc} showMessage={showMessage} />

      <SettingsGroup label={loc.settings.group.links}>
        {creatorLinks.map((link) => (
          <SettingRow
            key={link.url}
            compact
            icon={link.icon}
            title={link.title}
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
      <Callout tone="amber" icon={<AlertTriangle />} title={loc.settings.disclaimerTitle}>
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
