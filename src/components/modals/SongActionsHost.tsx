import React, { useEffect, useState } from 'react';
import type { Translations } from '../../i18n';
import type { TrackRecord } from '../../types/library';
import { SONG_CREDITS_EVENT, SONG_RADIO_EVENT } from '../../state/songActions';
import { SOUND_MODEL_ID, openModelSettings } from '../../state/modelSettings';
import type { ToastAction } from '../../hooks/useToasts';
import { errorMessage, invoke } from '../../api/ipc';
import type { SongRadio } from '../../types/discovery';
import { fmt } from '../../utils/fmt';

const SongCreditsModal = React.lazy(() => import('./SongCreditsModal').then((m) => ({ default: m.SongCreditsModal })));

export interface SongActionsHostProps {
  loc: Translations;
  onPlay: (track: TrackRecord) => void;
  showMessage: (message: string, isError?: boolean, action?: ToastAction) => void;
}

/** Listens for the actions of `state/songActions` and shows what they open. */
export const SongActionsHost: React.FC<SongActionsHostProps> = ({ loc, onPlay, showMessage }) => {
  const [creditsTrack, setCreditsTrack] = useState<TrackRecord | null>(null);

  useEffect(() => {
    const openCredits = async (event: Event) => {
      const trackId = (event as CustomEvent<number>).detail;
      try {
        setCreditsTrack(await invoke<TrackRecord | null>('get_library_track', { trackId, path: null }));
      } catch (e: unknown) {
        showMessage(errorMessage(e), true);
      }
    };
    window.addEventListener(SONG_CREDITS_EVENT, openCredits);
    return () => window.removeEventListener(SONG_CREDITS_EVENT, openCredits);
  }, [showMessage]);

  useEffect(() => {
    const startRadio = async (event: Event) => {
      const trackId = (event as CustomEvent<number>).detail;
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
    window.addEventListener(SONG_RADIO_EVENT, startRadio);
    return () => window.removeEventListener(SONG_RADIO_EVENT, startRadio);
  }, [loc, showMessage]);

  if (!creditsTrack) return null;

  return (
    <React.Suspense fallback={null}>
      <SongCreditsModal
        key={creditsTrack.id}
        track={creditsTrack}
        loc={loc}
        onPlay={onPlay}
        onClose={() => setCreditsTrack(null)}
      />
    </React.Suspense>
  );
};
