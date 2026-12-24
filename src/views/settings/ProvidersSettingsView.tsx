import React from 'react';
import { Globe } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import { useProvidersConfig } from '../../hooks/useProvidersConfig';
import { toMegabytes } from '../../utils/fileSizeFormat';
import { fmt } from '../../utils/fmt';
import { resolveSearchCopy } from '../search/searchCopy';
import { ProvidersPanel } from '../search/sections/ProvidersPanel';
import { SettingsPage } from './SettingsPage';
import { requestOpenSettings } from '../../state/settingsNavigation';

export interface ProvidersSettingsViewProps {
  loc: Translations;
  showMessage?: (msg: string, isError?: boolean) => void;
}

/** Settings → Providers tab: configures streaming providers, sign-in, and the disk cache limit. */
export const ProvidersSettingsView: React.FC<ProvidersSettingsViewProps> = ({ loc, showMessage }) => {
  const copy = resolveSearchCopy(loc);
  const {
    providers,
    hasLoadedProviders,
    isLoadingProviders,
    activeProvider,
    cacheStats,
    toolsStatus,
    isSubmittingAuth,
    authError,
    setAuthError,
    toggleProviderEnabled,
    signInYouTube,
    openYouTubeBrowserAuth,
    importYouTubeFromBrowser,
    configureNavidrome,
    configureJellyfin,
    signOutProvider,
    switchToGuestMode,
    updateCacheSettings,
    clearStreamCache,
    youtubeQuality,
    updateYouTubeQuality,
  } = useProvidersConfig({ showMessage });

  const handleClearStreamCache = async () => {
    const freed = await clearStreamCache();
    showMessage?.(fmt(copy.clearedCacheMsg, toMegabytes(freed, 1)));
  };

  return (
    <SettingsPage title={loc.settings.nav.providers} icon={<Globe />}>
      <ProvidersPanel
        loc={loc}
        providers={providers}
        isLoading={isLoadingProviders && !hasLoadedProviders}
        activeProvider={activeProvider}
        cacheStats={cacheStats}
        toolsStatus={toolsStatus}
        isSubmitting={isSubmittingAuth}
        authError={authError}
        onClearError={() => setAuthError(null)}
        onToggleProviderEnabled={toggleProviderEnabled}
        onSignInYouTube={signInYouTube}
        onOpenYouTubeBrowserAuth={openYouTubeBrowserAuth}
        onImportYouTubeBrowserCookies={importYouTubeFromBrowser}
        onConfigureNavidrome={configureNavidrome}
        onConfigureJellyfin={configureJellyfin}
        onSignOutProvider={signOutProvider}
        onSwitchToGuestMode={switchToGuestMode}
        onUpdateCacheSettings={updateCacheSettings}
        youtubeQuality={youtubeQuality}
        onChangeYouTubeQuality={updateYouTubeQuality}
        onClearStreamCache={handleClearStreamCache}
        onManageTools={() => requestOpenSettings('tools')}
      />
    </SettingsPage>
  );
};
