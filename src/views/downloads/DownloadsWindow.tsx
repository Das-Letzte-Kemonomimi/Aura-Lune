import React, { useEffect } from 'react';
import { invoke } from '../../api/ipc';
import { getTranslations, loadLocale } from '../../i18n';
import { useDownloadsManager, type UseDownloadsManagerOptions } from '../../hooks/useDownloadsManager';
import { useLanguage } from '../../hooks/useLanguage';
import { useThemeManager } from '../../hooks/useThemeManager';
import { useSnapshot } from '../../state/snapshotStore';
import { downloadJobsStore } from '../../state/volatileStores';
import { libraryQueueItem, newQueueItemId } from '../../utils/queueItem';
import { DownloadsView } from './DownloadsView';

function playPath(path: string): void {
  void invoke('load_file', { path }).then(() => invoke('play'));
}

const DOWNLOAD_ACTIONS: UseDownloadsManagerOptions = {
  onPlayTrack: (track) => playPath(track.path),
  onPlayPath: playPath,
  onAddToQueue: (track) => void invoke('add_uris_to_queue', { uris: [track.path] }),
  onAddTrackNext: (track) => void invoke('add_next_to_queue', { item: libraryQueueItem(track, newQueueItemId()) }),
  onAddUriToQueue: (path) => invoke('add_uris_to_queue', { uris: [path] }),
};

const ignoreMessage = () => {};

/**
 * Slim root for the secondary pop-out Downloads window (`index.html?view=downloads`).
 * Job state lives in Rust and events broadcast to every window, so this window stays
 * automatically synchronized with the main Downloads tab.
 */
export const DownloadsWindow: React.FC = () => {
  const { language } = useLanguage();
  const loc = getTranslations(language);

  useEffect(() => {
    void loadLocale(language);
  }, [language]);

  const { loadThemes } = useThemeManager({
    showMessage: ignoreMessage,
    loc,
  });

  useEffect(() => {
    void loadThemes();
  }, [loadThemes]);

  const downloads = useDownloadsManager(DOWNLOAD_ACTIONS);
  const jobs = useSnapshot(downloadJobsStore);

  return (
    <div className="min-h-screen bg-deep px-4 py-4 text-fg sm:px-6 sm:py-5">
      <div className="mx-auto max-w-5xl">
        <DownloadsView loc={loc} jobs={jobs} downloads={downloads} />
      </div>
    </div>
  );
};
