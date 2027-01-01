import React, { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { useLibraryActions, usePreferencesActions, usePreferencesState } from '../../contexts/appContexts';
import { SOUND_MODEL_ID, openModelSettings } from '../../state/modelSettings';
import { listenToSongActions } from '../../state/songActions';
import type { SongRadio } from '../../types/discovery';
import type { TrackRecord } from '../../types/library';
import { fmt } from '../../utils/fmt';

const SongCreditsModal = React.lazy(() => import('./SongCreditsModal').then((m) => ({ default: m.SongCreditsModal })));

/** Answers the track menus that ask through `state/songActions`: always listening. */
export function SongActionsHost() {
  const { loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { handlePlayLibraryTrack } = useLibraryActions();
  const [creditsTrack, setCreditsTrack] = useState<TrackRecord | null>(null);

  useEffect(() => {
    const openCredits = async (trackId: number) => {
      try {
        setCreditsTrack(await invoke<TrackRecord | null>('get_library_track', { trackId, path: null }));
      } catch (e: unknown) {
        showMessage(errorMessage(e), true);
      }
    };
    const startRadio = async (trackId: number) => {
      try {
        const radio = await invoke<SongRadio>('start_song_radio', { trackId });
        if (radio.model_missing) {
          showMessage(fmt(loc.discovery.radioNeedsModel, radio.track_count), false, {
            label: loc.tools.openSettings,
            onClick: () => openModelSettings(SOUND_MODEL_ID),
          });
          return;
        }
        const message = radio.by_sound ? loc.discovery.radioBySound : loc.discovery.radioByTags;
        showMessage(fmt(message, radio.track_count));
      } catch (e: unknown) {
        showMessage(fmt(loc.discovery.radioError, errorMessage(e)), true);
      }
    };
    return listenToSongActions(
      (trackId) => void openCredits(trackId),
      (trackId) => void startRadio(trackId),
    );
  }, [loc, showMessage]);

  if (!creditsTrack) return null;

  return (
    <React.Suspense fallback={null}>
      <SongCreditsModal
        key={creditsTrack.id}
        track={creditsTrack}
        loc={loc}
        onPlay={(track) => void handlePlayLibraryTrack(track)}
        onClose={() => setCreditsTrack(null)}
      />
    </React.Suspense>
  );
}
