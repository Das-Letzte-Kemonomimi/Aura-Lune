import { useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { invoke } from '../api/ipc';
import type { TrackListUpdater } from '../state/trackUpdates';
import type { AlbumRecord, LibraryTrackQuery, TrackRecord, TrackStatsData } from '../types/library';
import type { AlbumPlaybackBehavior, PlaybackStatus } from '../types/playback';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import { albumsById } from '../utils/albumLookup';
import { fmt } from '../utils/fmt';
import {
  buildPlaylistOrigins,
  NO_PLAYLIST_ORIGINS,
  type PlaylistOrigins,
  type PlaylistRef,
} from '../utils/playlistOrigins';
import { libraryQueueItem, newQueueItemId } from '../utils/queueItem';
import { formatTime } from '../utils/timeFormat';
import { applyAutoReplayGain, notifyDesktop, sendNowPlaying, updateMediaControls } from './libraryPlayback/nowPlaying';
import { useBookmarkActions } from './libraryPlayback/useBookmarkActions';
import { useFilePlayback } from './libraryPlayback/useFilePlayback';
import { useTrackActions } from './libraryPlayback/useTrackActions';
import { useAttempt, type Messenger } from './useAttempt';
import { NO_SENT_SCROBBLES, type ScrobbleAccounts, type SentScrobbles } from './useScrobblerManager';
import { useStableCallback } from './useStableCallback';

/** A slow start blocks other clicks no longer than this. */
const START_GUARD_MS = 4000;
/** A bookmark this close to the start is not worth resuming at. */
const MIN_RESUME_MS = 2000;

export interface UseLibraryPlaybackActionsOptions extends Messenger {
  updateTracks: (updater: TrackListUpdater) => void;
  albums: AlbumRecord[];
  queue: PlaybackQueue;
  refreshQueue: () => Promise<void>;
  albumPlaybackMode: AlbumPlaybackBehavior;
  /** Remembers which playlist the queue items made by a play action came from. */
  onPlaylistQueued: (origins: PlaylistOrigins, replace: boolean) => void;
  activeTrackId: number | null;
  setActiveTrackId: Dispatch<SetStateAction<number | null>>;
  setFilePath: Dispatch<SetStateAction<string>>;
  /** Takes the active track back from the engine, unless `isWanted` says no by then. */
  restoreActiveTrack: (isWanted: () => boolean) => Promise<void>;
  status: PlaybackStatus;
  setStatus: Dispatch<SetStateAction<PlaybackStatus>>;
  desktopNotificationsEnabled: boolean;
  replaygainMode: string;
  scrobbleAccounts: ScrobbleAccounts;
  sentScrobblesRef: RefObject<SentScrobbles>;
  setCurrentBookmark: Dispatch<SetStateAction<number | null>>;
  handleSeek: (posMs: number) => Promise<void>;
  handleScanPaths: (paths: string[], options?: { skipAutoActivate?: boolean }) => Promise<boolean>;
  /** The query of the list on screen, which the backend shuffles as a whole. */
  buildCurrentTrackQuery: (overrides?: Partial<LibraryTrackQuery>) => LibraryTrackQuery;
  setStatsModalTrack: Dispatch<SetStateAction<TrackStatsData | null>>;
}

/** An album's songs in the order of its discs. */
function inAlbumOrder(tracks: TrackRecord[]): TrackRecord[] {
  return tracks.toSorted(
    (a, b) => (a.disc_no || 1) - (b.disc_no || 1) || (a.track_no || 0) - (b.track_no || 0),
  );
}

function shuffled<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function useLibraryPlaybackActions(options: UseLibraryPlaybackActionsOptions) {
  const {
    albums,
    refreshQueue,
    albumPlaybackMode,
    onPlaylistQueued,
    setActiveTrackId,
    setFilePath,
    restoreActiveTrack,
    setStatus,
    setCurrentBookmark,
    buildCurrentTrackQuery,
    showMessage,
    loc,
  } = options;
  const attempt = useAttempt(options);

  // Number of the newest start. The song is shown as active before it has loaded, and only the
  // newest start may take that back.
  const newestStartRef = useRef(0);
  /** Begins a start and returns what to call when it failed or was refused. */
  const beginStart = useStableCallback(() => {
    const start = ++newestStartRef.current;
    const isNewest = () => newestStartRef.current === start;
    return async () => {
      if (isNewest()) await restoreActiveTrack(isNewest);
    };
  });

  const albumOf = (track: TrackRecord) =>
    track.album_id === null ? undefined : albumsById(albums).get(track.album_id);
  const queueItemsOf = (tracks: TrackRecord[]) =>
    tracks.map((track, index) => libraryQueueItem(track, `${newQueueItemId()}-${index}`, albumOf(track)?.title));

  /** Plays the track alone, without changing the queue. False when another file was opened since. */
  const playAlone = async (track: TrackRecord, resumeMs: number | null) => {
    if (!(await invoke<boolean>('load_file', { path: track.path }))) return false;
    if (resumeMs !== null) await invoke('seek', { positionMs: resumeMs, fade: false });
    await invoke('play');
    return true;
  };

  /** Puts the tracks in the queue, in place of what it holds or after it, and plays one of them. */
  const playInQueue = async (tracks: TrackRecord[], index: number, resumeMs: number | null, playlist?: PlaylistRef) => {
    const items = queueItemsOf(tracks);
    const isReplaced = albumPlaybackMode === 'replace';
    if (isReplaced) await invoke('set_queue', { items, startIndex: index, startPositionMs: resumeMs });
    else await invoke('extend_and_play_queue', { items, offset: index, startPositionMs: resumeMs });
    if (playlist) onPlaylistQueued(buildPlaylistOrigins(playlist, items), isReplaced);
    else if (isReplaced) onPlaylistQueued(NO_PLAYLIST_ORIGINS, true);
  };

  /** Set while a library track is on its way, so that a second click does not start another. */
  const startGuardRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Play a library track, with bookmarks, the queue context and the global loop
  const handlePlayLibraryTrack = useStableCallback(
    async (track: TrackRecord, contextTracks?: TrackRecord[], playlist?: PlaylistRef, startIndex?: number) => {
      if (startGuardRef.current) return;
      const releaseGuard = () => {
        clearTimeout(guard);
        // By then another start may have set its own.
        if (startGuardRef.current === guard) startGuardRef.current = null;
      };
      const guard = setTimeout(releaseGuard, START_GUARD_MS);
      startGuardRef.current = guard;

      const takeBack = beginStart();
      const album = albumOf(track);
      const isStarted = await attempt(async () => {
        setActiveTrackId(track.id);
        setFilePath(track.path);
        updateMediaControls(track, album);

        // Read before playback starts, so that resuming seeks silently during preroll (zero 0:00 blip).
        const bookmark = await invoke<number | null>('get_bookmark', { trackId: track.id }).catch(() => null);
        setCurrentBookmark(bookmark);
        const resumeMs = bookmark !== null && bookmark > MIN_RESUME_MS ? bookmark : null;

        if (albumPlaybackMode === 'single') {
          // Another file was opened since: everything below would be about the wrong song.
          if (!(await playAlone(track, resumeMs))) {
            await takeBack();
            return;
          }
        } else {
          const tracks = contextTracks?.length ? contextTracks : [track];
          const isInRange = startIndex !== undefined && startIndex >= 0 && startIndex < tracks.length;
          const index = isInRange ? startIndex : Math.max(0, tracks.findIndex((t) => t.id === track.id));
          await playInQueue(tracks, index, resumeMs, playlist);
        }
        await refreshQueue();

        showMessage(
          resumeMs === null
            ? fmt(loc.notifications.startedPlayback, track.title, track.artist)
            : fmt(loc.notifications.resumedTrack, track.title, formatTime(resumeMs)),
        );
        if (options.desktopNotificationsEnabled) {
          notifyDesktop(track.title, album?.title ? `${track.artist} • ${album.title}` : track.artist);
        }
        options.sentScrobblesRef.current = NO_SENT_SCROBBLES;
        sendNowPlaying(track, album?.title || null, options.scrobbleAccounts);
        if (options.replaygainMode === 'Auto') {
          void applyAutoReplayGain(track, options.activeTrackId, options.queue.shuffle);
        }
      });
      if (!isStarted) await takeBack();
      releaseGuard();
    },
  );

  const handlePlayAlbum = useStableCallback((albumTracks: TrackRecord[], startIndex?: number) => {
    const tracks = inAlbumOrder(albumTracks);
    const first = tracks.at(startIndex ?? 0) ?? tracks.at(0);
    if (first) void handlePlayLibraryTrack(first, tracks);
  });

  const handleAddAlbumToQueue = useStableCallback(async (albumTracks: TrackRecord[]) => {
    if (albumTracks.length === 0) return;
    await attempt(async () => {
      await invoke('add_uris_to_queue', { uris: inAlbumOrder(albumTracks).map((t) => t.path) });
      await refreshQueue();
      showMessage(fmt(loc.notifications.loadedTracksToQueueMsg, String(albumTracks.length)));
    });
  });

  /** Shuffles the whole filtered list in the backend: only one page of it is loaded here. */
  const shuffleCurrentList = async () => {
    const first = await invoke<QueueItem | null>('shuffle_library_query', {
      query: buildCurrentTrackQuery({ page: 1, page_size: 50 }),
    });
    if (!first) {
      showMessage(loc.library.empty, true);
      return;
    }
    await refreshQueue();
    await invoke('set_shuffle', { enabled: true });
    setStatus((prev) => ({ ...prev, state: 'Playing' }));
    showMessage(fmt(loc.notifications.playingMsg, first.title));
  };

  const shuffleTracks = async (sourceTracks: TrackRecord[], playlist?: PlaylistRef) => {
    const entries = shuffled(sourceTracks.map((track, originalIndex) => ({ track, originalIndex })));
    const items = queueItemsOf(entries.map(({ track }) => track));
    await invoke('set_queue', { items, startIndex: 0 });
    await invoke('set_shuffle', { enabled: true });
    await invoke('play');
    const origins = playlist && buildPlaylistOrigins(playlist, items, entries.map(({ originalIndex }) => originalIndex));
    onPlaylistQueued(origins ?? NO_PLAYLIST_ORIGINS, true);
    await refreshQueue();
    setActiveTrackId(entries[0].track.id);
    setFilePath(entries[0].track.path);
    showMessage(fmt(loc.notifications.shuffledTracksCount, String(entries.length)));
  };

  // Shuffle and immediately play the whole library or the track context
  const handleShuffleAll = useStableCallback(async (sourceTracks: TrackRecord[] = [], playlist?: PlaylistRef) => {
    await attempt(async () => {
      if (sourceTracks.length > 0) await shuffleTracks(sourceTracks, playlist);
      else if (playlist) showMessage(loc.library.empty, true);
      else await shuffleCurrentList();
    });
  });

  return {
    handlePlayLibraryTrack,
    handlePlayAlbum,
    handleAddAlbumToQueue,
    handleShuffleAll,
    ...useFilePlayback({ ...options, beginStart }),
    ...useBookmarkActions(options),
    ...useTrackActions(options),
  };
}
