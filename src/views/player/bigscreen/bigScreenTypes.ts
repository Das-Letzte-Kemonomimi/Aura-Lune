import type { Language } from '../../../i18n';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import type { AlbumRecord, PlaybackStatus, TrackBookmarkDto, TrackRecord } from '../../../types/player';
import type { SpectralBandTriple } from '../../../types/analysis';
import type { WaveformZoomData } from '../../../components/player/waveformDetail';
import type { PlaybackQueue, QueueItem } from '../../../types/queue';
import type { PlaylistOrigin } from '../../../utils/playlistOrigins';
import type { AmbienceMode } from '../../../components/player/ambienceModes';
import type { TapeType } from '../../../components/player/tapeThemes';
import type { DspCombinationInfo } from '../../dsp/DspStudioView';
import type { PlayerViewProps } from '../PlayerView';

export type BigScreenDspVibe = 'nightcore' | 'slowed' | 'vocal' | 'bass' | 'flat';

export interface BigScreenViewProps
  extends Pick<
    PlayerViewProps,
    | 'activeTrackKeyBpm'
    | 'sleepTimerRemainingSec'
    | 'sleepTimerTargetMode'
    | 'setIsAudioPathModalOpen'
    | 'setIsLoopEditorOpen'
    | 'handleToggleStopAfterCurrent'
    | 'handleCancelSleepTimer'
    | 'handleOpenAlbumInLibrary'
    | 'handleOpenArtistInLibrary'
    | 'currentTrackArtists'
    | 'showMessage'
  > {
  /** Changes with the state, track or sound settings; the live position and volume come from `livePlayback`. */
  status: PlaybackStatus;
  currentPlayingTrack: TrackRecord | null;
  currentAlbum: AlbumRecord | null;
  title: string;
  artist: string;
  album?: string | null;
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  trackPath?: string | null;
  isRadioStream?: boolean;
  cleanLiveTitle?: string | null;
  nowPlayingPlaylist?: PlaylistOrigin | null;
  dspCombination: DspCombinationInfo;
  dspBadgeTitle?: string;
  activeDspVibe?: BigScreenDspVibe | null;
  waveformPeaks?: number[];
  waveformBands?: SpectralBandTriple[];
  /** Full-resolution wave and beats for the DJ wave. */
  waveformZoom?: WaveformZoomData;
  isWaveformLoading?: boolean;
  currentLang?: Language;
  volumeUnit?: 'percent' | 'db';
  /** The deck, shared with Now Playing. */
  visualMode: NowPlayingVisualMode;
  onVisualModeChange: (mode: NowPlayingVisualMode) => void;
  vinylRpm: 33 | 45;
  onVinylRpmChange: (rpm: 33 | 45) => void;
  tapeType: TapeType;
  onTapeTypeChange: (type: TapeType) => void;
  tapeSpeed: '7.5' | '3.75';
  onTapeSpeedChange: (speed: '7.5' | '3.75') => void;
  /** Queue, A-B loop & bookmarks */
  queue: PlaybackQueue;
  albums?: AlbumRecord[];
  infinityQueue?: boolean;
  loopPointA?: number | null;
  loopPointB?: number | null;
  currentBookmark?: number | null;
  trackBookmarks?: TrackBookmarkDto[];
  /** Ambience backdrop settings */
  ambienceMode?: AmbienceMode;
  ambienceOpacity?: number;
  /** Actions */
  onCreateStemProject?: () => void;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (positionMs: number) => void;
  onSeekPreview?: (positionMs: number) => void;
  onSeekCommit?: (positionMs: number) => void;
  onSeekCancel?: () => void;
  onVolumeChange: (volume: number) => void;
  /** Mute / unmute that remembers the last level (`usePlaybackController().handleToggleMute`). */
  onToggleMute: () => void;
  /** Volume readout in the user's unit (`useVolumeUnit().formatVolumeValue`). */
  formatVolumeValue: (gain: number, unit?: 'percent' | 'db') => string;
  onToggleVolumeUnit: () => void;
  onToggleShuffle: () => void;
  onCycleLoopMode: () => void;
  onPlayQueueIndex?: (index: number, item: QueueItem) => void;
  onSaveBookmark?: () => void;
  onToggleFavorite?: () => void;
  onApplyDspVibe?: (vibe: BigScreenDspVibe) => void | Promise<void>;
  onOpenLoFiModal: () => void;
  onClose: () => void;
  onMatchCover?: () => void;
  onUploadCover?: () => void;
}
