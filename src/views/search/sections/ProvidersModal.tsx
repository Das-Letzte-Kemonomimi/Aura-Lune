import React, { useId } from 'react';
import { Plug } from '../../../components/ui/icons';
import { ModalBody, ModalHeader, ModalShell } from '../../../components/ui';
import type { ProviderCacheStats, ProviderStatus } from '../../../types/integrations';
import type { ExternalToolsStatus } from '../../../types/tools';
import type { Translations } from '../../../i18n';
import { resolveSearchCopy } from '../searchCopy';
import { ProvidersPanel } from './ProvidersPanel';

interface ProvidersModalProps {
  onClose: () => void;
  loc: Translations;
  providers: ProviderStatus[];
  activeProvider: ProviderStatus | null;
  cacheStats?: ProviderCacheStats | null;
  toolsStatus?: ExternalToolsStatus | null;
  isSubmitting: boolean;
  isUpdatingYtdlp?: boolean;
  authError: string | null;
  onClearError: () => void;
  onToggleProviderEnabled: (providerId: string, enabled: boolean) => Promise<unknown>;
  onSignInYouTube: (cookie: string) => Promise<boolean>;
  onOpenYouTubeBrowserAuth?: () => Promise<boolean>;
  onImportYouTubeBrowserCookies?: (options?: { quietNoSession?: boolean }) => Promise<boolean>;
  onConfigureNavidrome: (serverUrl: string, username: string, password: string) => Promise<boolean>;
  onConfigureJellyfin?: (serverUrl: string, username: string, password: string) => Promise<boolean>;
  onSignOutProvider: (providerId: string) => Promise<boolean>;
  onSwitchToGuestMode: () => Promise<void>;
  onUpdateCacheSettings?: (cacheEnabled: boolean, maxCacheMb: number) => Promise<unknown>;
  onClearStreamCache?: () => Promise<void>;
  onUpdateYtdlp?: () => Promise<unknown>;
  onResetYtdlp?: () => Promise<unknown>;
}

export const ProvidersModal: React.FC<ProvidersModalProps> = ({
  onClose,
  loc,
  providers,
  activeProvider,
  cacheStats,
  toolsStatus,
  isSubmitting,
  isUpdatingYtdlp,
  authError,
  onClearError,
  onToggleProviderEnabled,
  onSignInYouTube,
  onOpenYouTubeBrowserAuth,
  onImportYouTubeBrowserCookies,
  onConfigureNavidrome,
  onConfigureJellyfin,
  onSignOutProvider,
  onSwitchToGuestMode,
  onUpdateCacheSettings,
  onClearStreamCache,
  onUpdateYtdlp,
  onResetYtdlp,
}) => {
  const copy = resolveSearchCopy(loc);
  const id = useId();

  return (
    <ModalShell onClose={onClose} size="lg" labelledBy={`${id}-title`}>
      <ModalHeader
        titleId={`${id}-title`}
        icon={<Plug size={18} />}
        title={copy.providersTitle}
        subtitle={copy.providersSubtitle}
        onClose={onClose}
        closeLabel={loc.common?.close}
      />

      <ModalBody>
        <ProvidersPanel
          loc={loc}
          providers={providers}
          activeProvider={activeProvider}
          cacheStats={cacheStats}
          toolsStatus={toolsStatus}
          isSubmitting={isSubmitting}
          isUpdatingYtdlp={isUpdatingYtdlp}
          authError={authError}
          onClearError={onClearError}
          onToggleProviderEnabled={onToggleProviderEnabled}
          onSignInYouTube={onSignInYouTube}
          onOpenYouTubeBrowserAuth={onOpenYouTubeBrowserAuth}
          onImportYouTubeBrowserCookies={onImportYouTubeBrowserCookies}
          onConfigureNavidrome={onConfigureNavidrome}
          onConfigureJellyfin={onConfigureJellyfin}
          onSignOutProvider={onSignOutProvider}
          onSwitchToGuestMode={onSwitchToGuestMode}
          onUpdateCacheSettings={onUpdateCacheSettings}
          onClearStreamCache={onClearStreamCache}
          onUpdateYtdlp={onUpdateYtdlp}
          onResetYtdlp={onResetYtdlp}
        />
      </ModalBody>
    </ModalShell>
  );
};
