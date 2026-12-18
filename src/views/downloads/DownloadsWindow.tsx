import React, { useEffect } from 'react';
import { invoke } from '../../api/ipc';
import { getTranslations, loadLocale } from '../../i18n';
import { useDownloadsManager } from '../../hooks/useDownloadsManager';
import { useLanguage } from '../../hooks/useLanguage';
import { useThemeManager } from '../../hooks/useThemeManager';
import type { TrackRecord } from '../../types/library';
import { DownloadsView } from './DownloadsView';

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
    showMessage: () => {},
    loc,
  });

  useEffect(() => {
    void loadThemes();
  }, [loadThemes]);

  const downloads = useDownloadsManager({
    onPlayTrack: (track: TrackRecord) => {
      void invoke('load_file', { path: track.path }).then(() => invoke('play'));
    },
    onPlayPath: (path: string) => {
      void invoke('load_file', { path }).then(() => invoke('play'));
    },
    onAddToQueue: (track: TrackRecord) => {
      void invoke('add_uris_to_queue', { uris: [track.path] });
    },
    onAddTrackNext: (track: TrackRecord) => {
      void invoke('add_next_to_queue', {
        item: {
          id: `q-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          track_id: track.id,
          uri: track.path,
          title: track.title,
          artist: track.artist,
          album: null,
          duration_ms: track.duration_ms,
        },
      });
    },
    onAddUriToQueue: (path: string) => invoke('add_uris_to_queue', { uris: [path] }),
  });

  return (
    <div className="min-h-screen bg-deep px-4 py-4 text-fg sm:px-6 sm:py-5">
      <div className="mx-auto max-w-5xl">
        <DownloadsView loc={loc} downloads={downloads} />
      </div>
    </div>
  );
};
