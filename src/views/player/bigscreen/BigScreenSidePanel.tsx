import React from 'react';
import { LyricsView } from '../../../components/player/LyricsView';
import type { VocalsState } from '../../../hooks/useKaraokeVocals';
import type { Language, Translations } from '../../../i18n';
import type { BigScreenSidePanel as BigScreenSidePanelKind } from './bigScreenModel';
import type { BigScreenViewProps } from './bigScreenTypes';
import { BigScreenKaraoke } from './BigScreenKaraoke';
import { BigScreenQueuePanel } from './BigScreenQueuePanel';

export interface BigScreenSidePanelProps {
  panel: Exclude<BigScreenSidePanelKind, 'none'>;
  title: string;
  artist: string;
  album?: string | null;
  trackPath?: string | null;
  durationMs?: number | null;
  positionMs: number;
  currentLang: Language;
  vocals: VocalsState;
  props: BigScreenViewProps;
  t: Translations;
  onSeek: (positionMs: number) => void;
  onClose: () => void;
}

export const BigScreenSidePanel: React.FC<BigScreenSidePanelProps> = React.memo(({
  panel,
  title,
  artist,
  album,
  trackPath,
  durationMs,
  positionMs,
  currentLang,
  vocals,
  props,
  t,
  onSeek,
  onClose,
}) => {
  if (panel === 'karaoke') {
    return (
      <BigScreenKaraoke
        trackTitle={title}
        trackArtist={artist}
        trackAlbum={album}
        trackPath={trackPath}
        durationSec={durationMs ? durationMs / 1000 : null}
        positionMs={positionMs}
        vocals={vocals}
        onCreateStemProject={props.onCreateStemProject}
        t={t}
      />
    );
  }

  if (panel === 'queue') {
    return (
      <BigScreenQueuePanel
        queue={props.queue}
        tracks={props.tracks}
        albums={props.albums}
        infinityQueue={props.infinityQueue}
        onPlayQueueIndex={props.onPlayQueueIndex}
        onClose={onClose}
        t={t}
      />
    );
  }

  return (
    <LyricsView
      variant="cinema"
      trackTitle={title}
      trackArtist={artist}
      trackAlbum={album}
      trackPath={trackPath}
      durationSec={durationMs ? durationMs / 1000 : null}
      currentPositionMs={positionMs}
      currentLang={currentLang}
      onSeek={onSeek}
      onClose={onClose}
    />
  );
});
