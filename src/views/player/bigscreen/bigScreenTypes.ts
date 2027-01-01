import type { PlayerDeckProps } from '../sections/PlayerDeck';
import type { PlayerLampsProps } from '../sections/PlayerLamps';
import type { PlayerProgressSectionProps } from '../sections/PlayerProgressSection';
import type { PlayerTrackHeaderProps } from '../sections/PlayerTrackHeader';
import type { PlayerTransportProps } from '../sections/PlayerTransport';
import type { PlayerVolumeClusterProps } from '../sections/PlayerVolumeCluster';
import type { CoverMenuItemsProps } from '../sections/CoverMenuItems';
import type { PlayerViewProps } from '../PlayerView';

/** What the unit at the bottom shows: the parts of the Now Playing stage. */
export type BigScreenUnitParts = Omit<PlayerTrackHeaderProps, 'size'> &
  Omit<PlayerProgressSectionProps, 'height'> &
  PlayerLampsProps &
  PlayerTransportProps &
  PlayerVolumeClusterProps &
  Pick<PlayerViewProps, 'filePath' | 'handleSaveBookmark' | 'handleToggleFavorite'>;

export type BigScreenViewProps = BigScreenUnitParts &
  PlayerDeckProps &
  CoverMenuItemsProps &
  Pick<
    PlayerViewProps,
    | 'language'
    | 'infinityQueue'
    | 'activeDspVibe'
    | 'handleApplyDspVibe'
    | 'handlePlayQueueIndex'
    | 'handleOpenCreateStemProject'
    | 'ambienceMode'
  > & {
    ambienceOpacity: number;
    onClose: () => void;
  };
