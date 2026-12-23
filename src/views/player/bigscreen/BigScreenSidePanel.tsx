import React from 'react';
import { LyricsView } from '../../../components/player/LyricsView';
import type { VocalsState } from '../../../hooks/useKaraokeVocals';
import type { Translations } from '../../../i18n';
import type { BigScreenSidePanel as BigScreenSidePanelKind } from './bigScreenModel';
import type { BigScreenViewProps } from './bigScreenTypes';
import { BigScreenKaraoke } from './BigScreenKaraoke';
import { BigScreenQueuePanel } from './BigScreenQueuePanel';

export type BigScreenSidePanelProps = Pick<
  BigScreenViewProps,
  | 'status'
  | 'title'
  | 'artist'
  | 'album'
  | 'trackPath'
  | 'currentLang'
  | 'queue'
  | 'tracks'
  | 'albums'
  | 'infinityQueue'
  | 'onPlayQueueIndex'
  | 'onCreateStemProject'
  | 'onSeek'
> & {
  panel: Exclude<BigScreenSidePanelKind, 'none'>;
  vocals: VocalsState;
  t: Translations;
  showHud: boolean;
  onClose: () => void;
};

export const BigScreenSidePanel: React.FC<BigScreenSidePanelProps> = React.memo(({
  panel,
  status,
  title,
  artist,
  album,
  trackPath,
  currentLang = 'en',
  queue,
  tracks,
  albums,
  infinityQueue,
  onPlayQueueIndex,
  onCreateStemProject,
  onSeek,
  vocals,
  t,
  showHud,
  onClose,
}) => {
  const durationSec = status.duration_ms ? status.duration_ms / 1000 : null;

  if (panel === 'karaoke') {
    return (
      <BigScreenKaraoke
        trackTitle={title}
        trackArtist={artist}
        trackAlbum={album}
        trackPath={trackPath}
        durationSec={durationSec}
        positionMs={status.position_ms}
        vocals={vocals}
        onCreateStemProject={onCreateStemProject}
        t={t}
      />
    );
  }

  if (panel === 'queue') {
    return (
      <BigScreenQueuePanel
        queue={queue}
        tracks={tracks}
        albums={albums}
        infinityQueue={infinityQueue}
        onPlayQueueIndex={onPlayQueueIndex}
        onClose={onClose}
        t={t}
      />
    );
  }

  return (
    <LyricsView
      variant="cinema"
      chromeVisible={showHud}
      trackTitle={title}
      trackArtist={artist}
      trackAlbum={album}
      trackPath={trackPath}
      trackId={status.current_track?.track_id ?? null}
      durationSec={durationSec}
      currentPositionMs={status.position_ms}
      currentLang={currentLang}
      onSeek={onSeek}
      onClose={onClose}
    />
  );
});

BigScreenSidePanel.displayName = 'BigScreenSidePanel';
