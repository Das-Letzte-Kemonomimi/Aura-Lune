import React, { useMemo } from 'react';
import {
  useLibraryActions,
  useLibraryState,
  useModalActions,
  useModalState,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
} from '../../../contexts/appContexts';
import { errorMessage, invoke } from '../../../api/ipc';
import type { TrackRecord } from '../../../types/library';
import type { QueueItem } from '../../../types/queue';
import { fmt } from '../../../utils/fmt';

const CoverArtPickerModal = React.lazy(() => import('../CoverArtPickerModal').then((m) => ({ default: m.CoverArtPickerModal })));
const TrackStatsModal = React.lazy(() => import('../TrackStatsModal').then((m) => ({ default: m.TrackStatsModal })));
const AuraluneRecapModal = React.lazy(() => import('../recap/AuraluneRecapModal').then((m) => ({ default: m.AuraluneRecapModal })));
const TagEditorModal = React.lazy(() => import('../TagEditorModal').then((m) => ({ default: m.TagEditorModal })));
const CueSheetModal = React.lazy(() => import('../CueSheetModal').then((m) => ({ default: m.CueSheetModal })));
const DownloadHubModal = React.lazy(() => import('../DownloadHubModal').then((m) => ({ default: m.DownloadHubModal })));
const DuplicateFinderModal = React.lazy(() => import('../DuplicateFinderModal').then((m) => ({ default: m.DuplicateFinderModal })));
const FileRenamerModal = React.lazy(() => import('../FileRenamerModal').then((m) => ({ default: m.FileRenamerModal })));

/** Finds a cover online for an album. */
export function CoverArtPickerModalHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { coverPickerState } = useModalState();
  const { closeCoverPicker } = useModalActions();
  const { currentPlayingTrack } = usePlaybackState();
  const { setTrackDirectCover } = usePlaybackActions();
  const { setAlbums, loadLibrary } = useLibraryActions();
  if (!coverPickerState) return null;
  const { isOpen, albumId, title, artist } = coverPickerState;

  return (
    <CoverArtPickerModal
      isOpen={isOpen}
      onClose={closeCoverPicker}
      albumId={albumId}
      initialAlbum={title}
      initialArtist={artist}
      trackId={currentPlayingTrack?.id || null}
      currentLang={language}
      onCoverApplied={async (coverDataUri) => {
        setTrackDirectCover(coverDataUri);
        setAlbums((prev) => prev.map((a) => (a.id === albumId ? { ...a, cover_path: coverDataUri } : a)));
        showMessage(fmt(loc.notifications.mbCoverMatched, title));
        if (albumId <= 0) await loadLibrary();
      }}
    />
  );
}

/** How often and when a track was played. */
export function TrackStatsModalHost() {
  const { language } = usePreferencesState();
  const { statsModalTrack } = useModalState();
  const { closeTrackStats } = useModalActions();
  const { handleResetTrackPlays } = useLibraryActions();
  if (!statsModalTrack) return null;

  return (
    <TrackStatsModal
      track={statsModalTrack}
      currentLang={language}
      onClose={closeTrackStats}
      onResetPlays={handleResetTrackPlays}
    />
  );
}

/** The weekly, monthly and yearly summary. */
export function RecapModalHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { handlePlayLibraryTrack } = useLibraryActions();
  const { setIsRecapModalOpen } = useModalActions();

  return (
    <AuraluneRecapModal
      isOpen
      onClose={() => setIsRecapModalOpen(false)}
      currentLang={language}
      onPlayTrackId={async (trackId) => {
        try {
          const track = await invoke<TrackRecord | null>('get_library_track', { trackId, path: null });
          if (track) await handlePlayLibraryTrack(track);
        } catch (e: unknown) {
          showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        }
      }}
    />
  );
}

/** Edits the tags of a file. */
export function TagEditorModalHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { tagEditorTrack } = useModalState();
  const { setTagEditorTrack } = useModalActions();
  const { loadLibrary } = useLibraryActions();
  if (!tagEditorTrack) return null;

  return (
    <TagEditorModal
      trackId={tagEditorTrack.id}
      filePath={tagEditorTrack.path}
      format={tagEditorTrack.format}
      bitDepth={tagEditorTrack.bit_depth}
      sampleRate={tagEditorTrack.sample_rate}
      channels={tagEditorTrack.channels}
      fileSize={tagEditorTrack.file_size}
      currentLang={language}
      onClose={() => setTagEditorTrack(null)}
      onSaveSuccess={() => {
        void loadLibrary();
        showMessage(loc.tagEditor.successMsg);
      }}
    />
  );
}

/** Opens a `.cue` sheet and plays or queues its tracks. */
export function CueSheetModalHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { setIsCueModalOpen } = useModalActions();
  const { albums } = useLibraryState();
  const { handleLoadAndPlay } = useLibraryActions();
  const { addItemsToQueue } = usePlaybackActions();
  // A sheet mostly names its audio file without a folder. Outside the library, the name is used as it is.
  const findTrack = (fileName: string) =>
    invoke<TrackRecord | null>('find_library_track_by_file_name', { fileName }).catch((e: unknown) => {
      console.warn('Failed to look up the audio file of the cue sheet:', errorMessage(e));
      return null;
    });

  return (
    <CueSheetModal
      currentLang={language}
      onClose={() => setIsCueModalOpen(false)}
      onPlayCueTrack={async (audioFile, cueTrack) => {
        const track = await findTrack(audioFile);
        void handleLoadAndPlay(track?.path ?? audioFile, cueTrack.start_offset_ms);
        showMessage(fmt(loc.notifications.cuePlaybackStarted, cueTrack.title, String(cueTrack.number)));
      }}
      onAddCueTracksToQueue={async (audioFile, cueTracks) => {
        const track = await findTrack(audioFile);
        const album = track?.album_id ? albums.find((a) => a.id === track.album_id) : null;
        const items: QueueItem[] = cueTracks.map((ct) => ({
          id: `cue-${ct.number}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          track_id: track?.id ?? null,
          uri: track?.path ?? audioFile,
          title: ct.title,
          artist: ct.performer || track?.artist || 'Unknown',
          album: album?.title || null,
          duration_ms: ct.duration_ms || 180000,
        }));
        await addItemsToQueue(items, fmt(loc.notifications.cueTracksAdded, String(cueTracks.length)));
      }}
    />
  );
}

/** Free and legal music to download. */
export function DownloadHubModalHost() {
  const { language } = usePreferencesState();
  const { setShowDownloadHub } = useModalActions();
  const { loadLibrary, handleLoadAndPlay } = useLibraryActions();

  return (
    <DownloadHubModal
      isOpen
      onClose={() => setShowDownloadHub(false)}
      onRefreshLibrary={loadLibrary}
      onPlayPath={(path) => void handleLoadAndPlay(path)}
      currentLang={language}
    />
  );
}

/** Finds the same song saved more than once. */
export function DuplicateFinderModalHost() {
  const { language } = usePreferencesState();
  const { setIsDuplicateFinderOpen } = useModalActions();
  const { loadLibrary, handleLoadAndPlay } = useLibraryActions();

  return (
    <DuplicateFinderModal
      onClose={() => setIsDuplicateFinderOpen(false)}
      onPlayTrack={(path) => void handleLoadAndPlay(path)}
      onLibraryChanged={loadLibrary}
      currentLang={language}
    />
  );
}

/** Renames the files of the list page on screen by a pattern. */
export function FileRenamerModalHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { setIsFileRenamerOpen } = useModalActions();
  const { trackPage } = useLibraryState();
  const { loadLibrary } = useLibraryActions();
  // The dialog reads a new preview for every new list.
  const tracks = useMemo(
    () => (trackPage?.tracks ?? []).map(({ id, title, artist, path }) => ({ id, title, artist, path })),
    [trackPage],
  );

  return (
    <FileRenamerModal
      tracks={tracks}
      onClose={() => setIsFileRenamerOpen(false)}
      onRenamedSuccess={() => {
        void loadLibrary();
        showMessage(fmt(loc.fileRenamer.renameSuccess, '').replace('  ', ' ').trim());
      }}
      currentLang={language}
    />
  );
}
