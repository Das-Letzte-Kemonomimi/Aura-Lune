import React, { useId, useState } from 'react';
import { Button, FieldLabel, TextField } from '../../../components/ui';
import type { ProviderStatus } from '../../../types/integrations';
import type { SearchCopy } from '../searchCopy';

export interface SelfHostedAuthFormProps {
  provider: ProviderStatus;
  copy: SearchCopy;
  isSubmitting: boolean;
  onSubmit: (serverUrl: string, username: string, password: string) => Promise<boolean>;
  onSuccess: () => void;
}

function parseSignedInHint(authStatus: ProviderStatus['auth_status']): { user: string; url: string } {
  if (authStatus.kind !== 'signed_in') {
    return { user: '', url: '' };
  }
  const idx = authStatus.account_label.indexOf(' @ ');
  if (idx <= 0) {
    return { user: '', url: '' };
  }
  const user = authStatus.account_label.slice(0, idx).trim();
  const hostOrUrl = authStatus.account_label.slice(idx + 3).trim();
  const url = /^https?:\/\//i.test(hostOrUrl) ? hostOrUrl : '';
  return { user, url };
}

/** Isolated per-provider credentials form so inputs never leak between Navidrome and Jellyfin. */
export const SelfHostedAuthForm: React.FC<SelfHostedAuthFormProps> = ({
  provider,
  copy,
  isSubmitting,
  onSubmit,
  onSuccess,
}) => {
  const id = useId();
  const hint = parseSignedInHint(provider.auth_status);
  const [serverUrl, setServerUrl] = useState(hint.url);
  const [serverUser, setServerUser] = useState(hint.user);
  const [serverPass, setServerPass] = useState('');

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await onSubmit(serverUrl, serverUser, serverPass);
        if (ok) {
          setServerPass('');
          onSuccess();
        }
      }}
      className="flex flex-col gap-2.5 border-t border-line pt-3"
    >
      <div>
        <FieldLabel htmlFor={`${id}-${provider.id}-url`}>{copy.navUrlLabel}</FieldLabel>
        <TextField
          id={`${id}-${provider.id}-url`}
          value={serverUrl}
          onChange={(e) => setServerUrl(e.target.value)}
          placeholder={copy.navUrlPlaceholder}
        />
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor={`${id}-${provider.id}-user`}>{copy.navUserLabel}</FieldLabel>
          <TextField
            id={`${id}-${provider.id}-user`}
            value={serverUser}
            onChange={(e) => setServerUser(e.target.value)}
            placeholder={copy.navUserPlaceholder}
          />
        </div>
        <div>
          <FieldLabel htmlFor={`${id}-${provider.id}-pass`}>{copy.navPassLabel}</FieldLabel>
          <TextField
            id={`${id}-${provider.id}-pass`}
            type="password"
            value={serverPass}
            onChange={(e) => setServerPass(e.target.value)}
            placeholder={copy.navPassPlaceholder}
          />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={isSubmitting || !serverUrl.trim() || !serverUser.trim() || !serverPass}
        >
          {copy.navConnectBtn}
        </Button>
      </div>
    </form>
  );
};
