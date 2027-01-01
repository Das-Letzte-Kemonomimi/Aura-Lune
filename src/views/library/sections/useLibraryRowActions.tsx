import { useMemo } from 'react';
import { Activity, BarChart3, FolderOpen, FolderPlus, ListPlus, Play, Radio, Sliders, Tag as TagIcon, Users } from '../../../components/ui/icons';
import { requestSongCredits, requestSongRadio } from '../../../state/songActions';
import type { LibraryViewProps } from '../LibraryView';
import type { TrackRowActions } from './libraryColumnCells';

export type LibraryRowActionProps = Pick<
  LibraryViewProps,
  | 'loc'
  | 'handlePlayLibraryTrack'
  | 'handleToggleFavorite'
  | 'handleAddTrackToQueue'
  | 'handleAddTrackNextToQueue'
  | 'handleSetTrackRating'
  | 'handleOpenContainingFolder'
  | 'handleScanTrackReplayGain'
  | 'setStatsModalTrack'
  | 'setTagEditorTrack'
  | 'setTrackToAddToPlaylist'
  | 'setShowPlaylistModal'
  | 'openCreateStemProject'
>;

/** Handlers and the More menu of a library row, stable so memoised rows re-render only on their own data. */
export function useLibraryRowActions(
  {
    loc,
    handlePlayLibraryTrack,
    handleToggleFavorite,
    handleAddTrackToQueue,
    handleAddTrackNextToQueue,
    handleSetTrackRating,
    handleOpenContainingFolder,
    handleScanTrackReplayGain,
    setStatsModalTrack,
    setTagEditorTrack,
    setTrackToAddToPlaylist,
    setShowPlaylistModal,
    openCreateStemProject,
  }: LibraryRowActionProps,
  toggleSelected: (trackId: number, range: boolean) => void,
): TrackRowActions {
  return useMemo<TrackRowActions>(
    () => ({
      play: ({ track }) => void handlePlayLibraryTrack(track),
      toggleSelected: ({ track }, range) => toggleSelected(track.id, range),
      toggleFavorite: handleToggleFavorite,
      addToQueue: handleAddTrackToQueue,
      openStats: setStatsModalTrack,
      rate: handleSetTrackRating,
      openFolder: handleOpenContainingFolder,
      menuEntries: ({ track }) => [
        { label: loc.player.play, icon: <Play size={15} />, onSelect: () => handlePlayLibraryTrack(track) },
        { label: loc.library.playNext, icon: <ListPlus size={15} />, onSelect: (e) => handleAddTrackNextToQueue(track, e) },
        { label: loc.library.addToPlaylist, icon: <FolderPlus size={15} />, onSelect: () => { setTrackToAddToPlaylist(track); setShowPlaylistModal(true); } },
        { label: loc.library.tagEditorTooltip, icon: <TagIcon size={15} />, onSelect: () => setTagEditorTrack(track) },
        { label: loc.settings.scanReplayGainTrack, icon: <Activity size={15} />, onSelect: () => handleScanTrackReplayGain(track) },
        { label: loc.library.createStemProjectTooltip, icon: <Sliders size={15} />, onSelect: () => openCreateStemProject(track) },
        { label: loc.discovery.startRadio, icon: <Radio size={15} />, onSelect: () => requestSongRadio(track.id) },
        { label: loc.credits.menuItem, icon: <Users size={15} />, onSelect: () => requestSongCredits(track.id) },
        { label: loc.player.trackStats, icon: <BarChart3 size={15} />, onSelect: () => setStatsModalTrack(track) },
        { label: loc.library.openContainingFolder, icon: <FolderOpen size={15} />, onSelect: (e) => handleOpenContainingFolder(track.path, e) },
      ],
    }),
    [
      handleAddTrackNextToQueue,
      handleAddTrackToQueue,
      handleOpenContainingFolder,
      handlePlayLibraryTrack,
      handleScanTrackReplayGain,
      handleSetTrackRating,
      handleToggleFavorite,
      loc,
      openCreateStemProject,
      setShowPlaylistModal,
      setStatsModalTrack,
      setTagEditorTrack,
      setTrackToAddToPlaylist,
      toggleSelected,
    ],
  );
}
