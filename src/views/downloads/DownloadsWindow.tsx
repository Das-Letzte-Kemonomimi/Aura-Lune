import React, { useEffect } from 'react';
import { getTranslations } from '../../i18n';
import { DOWNLOADS_WINDOW_ACTIONS } from '../../hooks/downloadsWindowActions';
import { useDownloadsManager } from '../../hooks/useDownloadsManager';
import { useLanguage } from '../../hooks/useLanguage';
import { useThemeManager } from '../../hooks/useThemeManager';
import { useSnapshot } from '../../state/snapshotStore';
import { downloadJobsStore } from '../../state/volatileStores';
import { DownloadsView } from './DownloadsView';

const ignoreMessage = () => {};

/**
 * Slim root for the secondary pop-out Downloads window (`index.html?view=downloads`).
 * Job state lives in Rust and events broadcast to every window, so this window stays
 * automatically synchronized with the main Downloads tab.
 */
export const DownloadsWindow: React.FC = () => {
  const { language, restoreLanguage } = useLanguage();
  const loc = getTranslations(language);

  useEffect(() => {
    void restoreLanguage();
  }, [restoreLanguage]);

  const { loadThemes } = useThemeManager({
    showMessage: ignoreMessage,
    loc,
  });

  useEffect(() => {
    void loadThemes();
  }, [loadThemes]);

  const downloads = useDownloadsManager(DOWNLOADS_WINDOW_ACTIONS);
  const jobs = useSnapshot(downloadJobsStore);

  return (
    <div className="min-h-screen bg-deep px-4 py-4 text-fg sm:px-6 sm:py-5">
      <div className="mx-auto max-w-5xl">
        <DownloadsView loc={loc} jobs={jobs} downloads={downloads} />
      </div>
    </div>
  );
};
