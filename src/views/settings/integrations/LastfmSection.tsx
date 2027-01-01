import React, { useId, useState } from 'react';
import { CheckCircle2, ExternalLink } from '../../../components/ui/icons';
import { Button, Callout, FieldLabel, SettingRow, SettingsGroup, TextField } from '../../../components/ui';
import type { LastfmStatus } from '../../../hooks/useScrobblerManager';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { ToggleRow } from '../ToggleRow';

export interface LastfmSectionProps {
  loc: Translations;
  lastfmEnabled: boolean;
  lastfmUsername: string | null;
  lastfmSessionKey: string;
  lastfmPendingToken: string | null;
  lastfmTesting: boolean;
  lastfmStatus: LastfmStatus | null;
  lastfmCustomKey: string;
  lastfmCustomSecret: string;
  onToggleLastfm: (enabled: boolean) => void;
  onConnectLastfm: () => void;
  onConfirmLastfmAuth: () => void;
  onDisconnectLastfm: () => void;
  onManualLastfmSessionKeyChange: (key: string) => void;
  onValidateLastfmSession: () => void;
  onSaveLastfmCustomKeys: (key: string, secret: string) => void;
}

/** Last.fm scrobbler (official 2.0 API). */
export const LastfmSection: React.FC<LastfmSectionProps> = ({
  loc,
  lastfmEnabled,
  lastfmUsername,
  lastfmSessionKey,
  lastfmPendingToken,
  lastfmTesting,
  lastfmStatus,
  lastfmCustomKey,
  lastfmCustomSecret,
  onToggleLastfm,
  onConnectLastfm,
  onConfirmLastfmAuth,
  onDisconnectLastfm,
  onManualLastfmSessionKeyChange,
  onValidateLastfmSession,
  onSaveLastfmCustomKeys,
}) => {
  const id = useId();
  // The sign-in steps share one busy state, so the button that was pressed shows it.
  const [lastPressed, setLastPressed] = useState<'sign-in' | 'test' | null>(null);
  const press = (name: 'sign-in' | 'test', action: () => void) => () => {
    setLastPressed(name);
    action();
  };
  const buttonState = (name: 'sign-in' | 'test') => ({
    busy: lastfmTesting && lastPressed === name,
    disabled: lastfmTesting && lastPressed !== name,
  });

  return (
    <SettingsGroup label="Last.fm">
      <ToggleRow
        title={loc.settings.lastfmTitle}
        description={loc.settings.lastfmDesc}
        checked={lastfmEnabled}
        onChange={onToggleLastfm}
      />

      <SettingRow
        compact
        title={lastfmUsername ? `${loc.settings.lastfmConnectedAs}: @${lastfmUsername}` : loc.settings.lastfmNotConnected}
        control={
          <div className="flex flex-wrap justify-end gap-2">
            {!lastfmPendingToken ? (
              <Button size="sm" onClick={press('sign-in', onConnectLastfm)} {...buttonState('sign-in')}>
                <ExternalLink />
                {loc.settings.lastfmConnectBtn}
              </Button>
            ) : (
              <Button size="sm" onClick={press('sign-in', onConfirmLastfmAuth)} {...buttonState('sign-in')}>
                <CheckCircle2 />
                {loc.settings.lastfmConfirmAuthBtn}
              </Button>
            )}
            {lastfmSessionKey && (
              <Button size="sm" variant="danger" onClick={onDisconnectLastfm}>
                {loc.settings.lastfmDisconnectBtn}
              </Button>
            )}
          </div>
        }
      >
        <div className="flex flex-col gap-2.5">
          <div className="flex gap-2">
            <TextField
              type="password"
              aria-label={loc.settings.lastfmSessionKeyPlaceholder}
              placeholder={loc.settings.lastfmSessionKeyPlaceholder}
              value={lastfmSessionKey}
              onChange={(e) => onManualLastfmSessionKeyChange(e.target.value)}
            />
            <Button
              busy={buttonState('test').busy}
              disabled={buttonState('test').disabled || !lastfmSessionKey.trim()}
              onClick={press('test', onValidateLastfmSession)}
            >
              {loc.settings.lastfmTest}
            </Button>
          </div>
          {lastfmStatus?.kind === 'error' && <Callout tone="danger">{lastfmStatus.text}</Callout>}
          {lastfmStatus && lastfmStatus.kind !== 'error' && (
            <p
              role="status"
              className={cn('text-ui', lastfmStatus.kind === 'ok' ? 'font-semibold text-accent-green' : 'text-fg-secondary')}
            >
              {lastfmStatus.text}
            </p>
          )}
        </div>
      </SettingRow>

      <details className="px-4 py-3">
        <summary className="cursor-pointer text-xs font-semibold text-fg-muted hover:text-fg">
          {loc.settings.lastfmAdvancedKeys}
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <div>
            <FieldLabel htmlFor={`${id}-lf-key`}>{loc.settings.lastfmCustomApiKey}</FieldLabel>
            <TextField
              id={`${id}-lf-key`}
              size="sm"
              placeholder={loc.settings.apiKeyDefaultPlaceholder}
              value={lastfmCustomKey}
              onChange={(e) => onSaveLastfmCustomKeys(e.target.value, lastfmCustomSecret)}
            />
          </div>
          <div>
            <FieldLabel htmlFor={`${id}-lf-secret`}>{loc.settings.lastfmCustomApiSecret}</FieldLabel>
            <TextField
              id={`${id}-lf-secret`}
              type="password"
              size="sm"
              placeholder={loc.settings.apiSecretDefaultPlaceholder}
              value={lastfmCustomSecret}
              onChange={(e) => onSaveLastfmCustomKeys(lastfmCustomKey, e.target.value)}
            />
          </div>
        </div>
      </details>
    </SettingsGroup>
  );
};
