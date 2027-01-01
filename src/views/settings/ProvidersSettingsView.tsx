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
  const config = useProvidersConfig({ showMessage });

  const handleClearStreamCache = async () => {
    const freed = await config.clearStreamCache();
    if (freed !== null) showMessage?.(fmt(copy.clearedCacheMsg, toMegabytes(freed, 1)));
  };

  return (
    <SettingsPage title={loc.settings.nav.providers} icon={<Globe />}>
      <ProvidersPanel
        loc={loc}
        config={config}
        onClearStreamCache={handleClearStreamCache}
        onManageTools={() => requestOpenSettings('tools')}
      />
    </SettingsPage>
  );
};
