import React, { useCallback, useState } from 'react';
import {
  BarChart3,
  FileAudio,
  FolderOpen,
  ListX,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Sparkles,
  Upload,
} from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { IconButton, MenuDivider, MenuItem, Popover } from '../../../components/ui';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';
import { fmt } from '../../../utils/fmt';
import { QuickLoadForm } from './QuickLoadForm';
import { albumForCover, isStreamTrack, trackForStats } from './playerMoreModel';

export type PlayerMoreMenuProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'isQuickLoadOpen'
  | 'setIsQuickLoadOpen'
  | 'filePath'
  | 'setFilePath'
  | 'handleLoadFile'
  | 'currentPlayingTrack'
  | 'currentAlbum'
  | 'albums'
  | 'setStatsModalTrack'
  | 'handleOpenContainingFolder'
  | 'handleOpenCoverPicker'
  | 'handleUploadCustomCoverDirect'
  | 'nowPlayingPlaylist'
  | 'handleRemoveNowPlayingFromPlaylist'
  | 'setIsBigScreen'
  | 'toggleMiniPlayer'
> & {
  status: PlaybackStatus;
};

/** Everything about the song or the window that is not needed while listening. */
export const PlayerMoreMenu: React.FC<PlayerMoreMenuProps> = React.memo(({
  albums,
  currentAlbum,
  currentPlayingTrack,
  filePath,
  handleLoadFile,
  handleOpenContainingFolder,
  handleOpenCoverPicker,
  handleRemoveNowPlayingFromPlaylist,
  handleUploadCustomCoverDirect,
  isQuickLoadOpen,
  loc,
  nowPlayingPlaylist,
  setFilePath,
  setIsBigScreen,
  setIsQuickLoadOpen,
  setStatsModalTrack,
  status,
  toggleMiniPlayer,
}) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const closeQuickLoad = useCallback(() => setIsQuickLoadOpen(false), [setIsQuickLoadOpen]);
  const titled = useShortcutTitle(loc);
  const location = currentPlayingTrack?.path || status.current_track?.uri || filePath || '';
  const isStream = isStreamTrack(status);
  /** Closes the menu, then acts. */
  const pick = (action: () => void) => () => {
    close();
    action();
  };

  return (
    // The path form opens from the same button, after the menu closes (and from the command palette).
    <Popover
      open={isQuickLoadOpen}
      onClose={closeQuickLoad}
      fixed
      role="dialog"
      label={loc.player.quickLoadTitle}
      className="w-108 max-w-[calc(100vw-2rem)] gap-3 p-4"
      trigger={
        <Popover
          open={open}
          onClose={close}
          fixed
          maxHeightPx={480}
          label={loc.player.more}
          className="min-w-60"
          trigger={
            <IconButton
              label={loc.player.more}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => {
                closeQuickLoad();
                setOpen((v) => !v);
              }}
              className="text-fg-secondary"
            >
              <MoreHorizontal />
            </IconButton>
          }
        >
          <MenuItem icon={<FileAudio size={16} />} onClick={pick(() => setIsQuickLoadOpen(true))}>
            {loc.player.openFile}
          </MenuItem>
          {location && !isStream && (
            <MenuItem icon={<FolderOpen size={16} />} onClick={(e) => { close(); handleOpenContainingFolder(location, e); }}>
              {loc.queue.openContainingFolder}
            </MenuItem>
          )}
          <MenuItem
            icon={<BarChart3 size={16} />}
            onClick={pick(() => setStatsModalTrack(currentPlayingTrack ?? trackForStats(status, filePath, loc.player.unknownArtist)))}
          >
            {loc.player.trackStats} ({currentPlayingTrack?.play_count ?? 0} {loc.player.plays})
          </MenuItem>
          {nowPlayingPlaylist && (
            <MenuItem
              danger
              icon={<ListX size={16} />}
              title={fmt(loc.playlists.removeCurrentTitle, nowPlayingPlaylist.playlistName)}
              onClick={pick(handleRemoveNowPlayingFromPlaylist)}
            >
              {loc.playlists.removeCurrent}
            </MenuItem>
          )}
          {!isStream && !currentAlbum?.is_placeholder && (
            <>
              <MenuDivider />
              <MenuItem
                icon={<Sparkles size={16} />}
                title={loc.covers.matchCoverTitle}
                onClick={pick(() => handleOpenCoverPicker(albumForCover(currentAlbum, currentPlayingTrack, albums, status)))}
              >
                {loc.covers.matchCover}
              </MenuItem>
              <MenuItem icon={<Upload size={16} />} onClick={pick(() => handleUploadCustomCoverDirect(currentAlbum))}>
                {loc.covers.uploadCustomCover}
              </MenuItem>
            </>
          )}
          <MenuDivider />
          <MenuItem icon={<Maximize2 size={16} />} title={titled('fullscreen', loc.shortcuts.fullscreen)} onClick={pick(() => setIsBigScreen(true))}>
            {loc.player.fullScreen}
          </MenuItem>
          <MenuItem icon={<Minimize2 size={16} />} title={titled('miniPlayer', loc.shortcuts.miniPlayer)} onClick={pick(toggleMiniPlayer)}>
            {loc.nav.miniPlayer}
          </MenuItem>
        </Popover>
      }
    >
      <QuickLoadForm loc={loc} filePath={filePath} setFilePath={setFilePath} handleLoadFile={handleLoadFile} onClose={closeQuickLoad} />
    </Popover>
  );
});

PlayerMoreMenu.displayName = 'PlayerMoreMenu';
