import React, { useId } from 'react';
import { Plug } from '../../../components/ui/icons';
import { ModalBody, ModalHeader, ModalShell } from '../../../components/ui';
import type {
  ProviderCacheStats,
  ProviderStatus,
  YouTubeStreamQuality,
} from '../../../types/integrations';
import type { ExternalToolsStatus } from '../../../types/tools';
import type { Translations } from '../../../i18n';
import { resolveSearchCopy } from '../searchCopy';
import { ProvidersPanel } from './ProvidersPanel';
import { requestOpenSettings } from '../../../state/settingsNavigation';

interface ProvidersModalProps {
  onClose: () => void;
  loc: Translations;
  providers: ProviderStatus[];
  activeProvider: ProviderStatus | null;
  cacheStats?: ProviderCacheStats | null;
  toolsStatus?: ExternalToolsStatus | null;
  isSubmitting: boolean;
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
  youtubeQuality?: YouTubeStreamQuality;
  onChangeYouTubeQuality?: (quality: YouTubeStreamQuality) => Promise<unknown>;
  onClearStreamCache?: () => Promise<void>;
}

export const ProvidersModal: React.FC<ProvidersModalProps> = ({
  onClose,
  loc,
  providers,
  activeProvider,
  cacheStats,
  toolsStatus,
  isSubmitting,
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
  youtubeQuality,
  onChangeYouTubeQuality,
  onClearStreamCache,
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
          youtubeQuality={youtubeQuality}
          onChangeYouTubeQuality={onChangeYouTubeQuality}
          onClearStreamCache={onClearStreamCache}
          onManageTools={() => {
            // Settings opens on top of the app, so this dialog steps aside first.
            onClose();
            requestOpenSettings('tools');
          }}
        />
      </ModalBody>
    </ModalShell>
  );
};
