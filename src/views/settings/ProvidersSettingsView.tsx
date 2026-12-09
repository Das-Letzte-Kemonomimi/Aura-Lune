import React from 'react';
import { Globe } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import { useProvidersConfig } from '../../hooks/useProvidersConfig';
import { fmt } from '../../utils/fmt';
import { resolveSearchCopy } from '../search/searchCopy';
import { ProvidersPanel } from '../search/sections/ProvidersPanel';
import { SettingsPage } from './SettingsPage';

export interface ProvidersSettingsViewProps {
  loc: Translations;
  showMessage?: (msg: string, isError?: boolean) => void;
}

/** Settings → Providers tab: configures streaming providers, sign-in, and the disk cache limit. */
export const ProvidersSettingsView: React.FC<ProvidersSettingsViewProps> = ({ loc, showMessage }) => {
  const copy = resolveSearchCopy(loc);
  const {
    providers,
    activeProvider,
    cacheStats,
    toolsStatus,
    isSubmittingAuth,
    isUpdatingYtdlp,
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
    updateYtDlp,
    resetYtDlp,
  } = useProvidersConfig({ showMessage });

  const handleClearStreamCache = async () => {
    const freed = await clearStreamCache();
    const mb = (freed / (1024 * 1024)).toFixed(1);
    showMessage?.(fmt(copy.clearedCacheMsg, mb));
  };

  const handleUpdateYtdlp = async () => {
    const status = await updateYtDlp();
    if (status?.yt_dlp.version) {
      showMessage?.(fmt(copy.ytdlpUpdatedMsg, status.yt_dlp.version));
    }
  };

  return (
    <SettingsPage title={loc.settings.nav.providers} icon={<Globe />} tone="cyan">
      <ProvidersPanel
        loc={loc}
        providers={providers}
        activeProvider={activeProvider}
        cacheStats={cacheStats}
        toolsStatus={toolsStatus}
        isSubmitting={isSubmittingAuth}
        isUpdatingYtdlp={isUpdatingYtdlp}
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
        onClearStreamCache={handleClearStreamCache}
        onUpdateYtdlp={handleUpdateYtdlp}
        onResetYtdlp={resetYtDlp}
      />
    </SettingsPage>
  );
};
