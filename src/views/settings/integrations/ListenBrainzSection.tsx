import React, { useId, useState } from 'react';
import { errorMessage, openExternalUrl } from '../../../api/ipc';
import { ExternalLink } from '../../../components/ui/icons';
import { Badge, Button, FieldLabel, SettingRow, SettingsGroup, TextField } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { StatusMessage } from './StatusMessage';
import { ToggleRow } from '../ToggleRow';

const PROFILE_URL = 'https://listenbrainz.org/profile';

export interface ListenBrainzSectionProps {
  loc: Translations;
  listenbrainzEnabled: boolean;
  listenbrainzToken: string;
  listenbrainzUser: string | null;
  listenbrainzStatusMsg: string | null;
  listenbrainzTesting: boolean;
  onToggleListenbrainz: (enabled: boolean) => void;
  onListenbrainzTokenChange: (token: string) => void;
  onTestListenbrainz: () => void;
}

/** ListenBrainz scrobbler (MetaBrainz ecosystem). */
export const ListenBrainzSection: React.FC<ListenBrainzSectionProps> = ({
  loc,
  listenbrainzEnabled,
  listenbrainzToken,
  listenbrainzUser,
  listenbrainzStatusMsg,
  listenbrainzTesting,
  onToggleListenbrainz,
  onListenbrainzTokenChange,
  onTestListenbrainz,
}) => {
  const id = useId();
  const [linkError, setLinkError] = useState<string | null>(null);

  // The app window opens no links itself, so the system browser has to.
  const handleOpenProfile = async (e: React.MouseEvent) => {
    e.preventDefault();
    setLinkError(null);
    try {
      await openExternalUrl(PROFILE_URL);
    } catch (err: unknown) {
      setLinkError(fmt(loc.notifications.openLinkError, errorMessage(err)));
    }
  };

  return (
    <SettingsGroup label="ListenBrainz" actions={<Badge tone="neutral">{loc.settings.openSourceBadge}</Badge>}>
      <ToggleRow
        title={loc.settings.listenbrainzTitle}
        description={loc.settings.listenbrainzDesc}
        checked={listenbrainzEnabled}
        onChange={onToggleListenbrainz}
      />
      <SettingRow compact title={loc.settings.listenbrainzToken}>
        <div className="flex flex-col gap-2.5">
          <FieldLabel htmlFor={`${id}-lb-token`} className="sr-only">
            {loc.settings.listenbrainzToken}
          </FieldLabel>
          <div className="flex gap-2">
            <TextField
              id={`${id}-lb-token`}
              type="password"
              placeholder={loc.settings.listenbrainzTokenPlaceholder}
              value={listenbrainzToken}
              onChange={(e) => onListenbrainzTokenChange(e.target.value)}
            />
            <Button
              variant="secondary"
              disabled={listenbrainzTesting || !listenbrainzToken.trim()}
              onClick={onTestListenbrainz}
            >
              {listenbrainzTesting ? loc.settings.listenbrainzTesting : loc.settings.listenbrainzTest}
            </Button>
          </div>
          {listenbrainzStatusMsg && (
            <StatusMessage ok={Boolean(listenbrainzUser)}>{listenbrainzStatusMsg}</StatusMessage>
          )}
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span>{loc.settings.listenbrainzRequiresAccount}</span>
            <a
              href={PROFILE_URL}
              onClick={handleOpenProfile}
              className="flex items-center gap-1 text-listenbrainz no-underline"
            >
              {loc.settings.listenbrainzGetToken} <ExternalLink size={14} />
            </a>
          </div>
          {linkError && <StatusMessage ok={false}>{linkError}</StatusMessage>}
        </div>
      </SettingRow>
    </SettingsGroup>
  );
};
