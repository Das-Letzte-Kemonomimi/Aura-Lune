import React, { useCallback, useState } from 'react';
import {
  BarChart3,
  FileAudio,
  FolderOpen,
  ListX,
  Maximize2,
  Minimize2,
  MoreHorizontal,
} from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { IconButton, MenuDivider, MenuItem, Popover } from '../../../components/ui';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';
import { fmt } from '../../../utils/fmt';
import { QuickLoadForm } from './QuickLoadForm';
import { CoverMenuItems, type CoverMenuItemsProps } from './CoverMenuItems';
import { isStreamTrack, trackForStats } from './playerMoreModel';

export type PlayerMoreMenuProps = CoverMenuItemsProps &
  Pick<
    PlayerViewProps,
    | 'isQuickLoadOpen'
    | 'setIsQuickLoadOpen'
    | 'filePath'
    | 'setFilePath'
    | 'handleLoadFile'
    | 'setStatsModalTrack'
    | 'handleOpenContainingFolder'
    | 'nowPlayingPlaylist'
    | 'handleRemoveNowPlayingFromPlaylist'
    | 'setIsBigScreen'
    | 'showMessage'
    | 'toggleMiniPlayer'
  >;

/** Everything about the song or the window that is not needed while listening. */
export const PlayerMoreMenu: React.FC<PlayerMoreMenuProps> = React.memo((props) => {
  const {
    currentAlbum,
    currentPlayingTrack,
    filePath,
    handleLoadFile,
    handleOpenContainingFolder,
    handleRemoveNowPlayingFromPlaylist,
    isQuickLoadOpen,
    loc,
    nowPlayingPlaylist,
    setFilePath,
    setIsBigScreen,
    setIsQuickLoadOpen,
    setStatsModalTrack,
    showMessage,
    status,
    toggleMiniPlayer,
  } = props;
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const closeQuickLoad = useCallback(() => setIsQuickLoadOpen(false), [setIsQuickLoadOpen]);
  const titled = useShortcutTitle(loc);
  const location = currentPlayingTrack?.path || status.current_track?.uri || filePath || '';
  const isStream = isStreamTrack(status, filePath);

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
          closeOnSelect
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
          <MenuItem icon={<FileAudio />} onClick={() => setIsQuickLoadOpen(true)}>
            {loc.player.openFile}
          </MenuItem>
          {location && !isStream && (
            <MenuItem icon={<FolderOpen />} onClick={(e) => handleOpenContainingFolder(location, e)}>
              {loc.queue.openContainingFolder}
            </MenuItem>
          )}
          <MenuItem
            icon={<BarChart3 />}
            onClick={() => setStatsModalTrack(currentPlayingTrack ?? trackForStats(status, filePath, loc.player.unknownArtist))}
          >
            {loc.player.trackStats} ({currentPlayingTrack?.play_count ?? 0} {loc.player.plays})
          </MenuItem>
          {nowPlayingPlaylist && (
            <MenuItem
              danger
              icon={<ListX />}
              title={fmt(loc.playlists.removeCurrentTitle, nowPlayingPlaylist.playlistName)}
              onClick={handleRemoveNowPlayingFromPlaylist}
            >
              {loc.playlists.removeCurrent}
            </MenuItem>
          )}
          {!isStream && !currentAlbum?.is_placeholder && (
            <>
              <MenuDivider />
              <CoverMenuItems {...props} />
            </>
          )}
          <MenuDivider />
          <MenuItem icon={<Maximize2 />} title={titled('fullscreen', loc.shortcuts.fullscreen)} onClick={() => setIsBigScreen(true)}>
            {loc.player.fullScreen}
          </MenuItem>
          <MenuItem icon={<Minimize2 />} title={titled('miniPlayer', loc.shortcuts.miniPlayer)} onClick={toggleMiniPlayer}>
            {loc.nav.miniPlayer}
          </MenuItem>
        </Popover>
      }
    >
      <QuickLoadForm loc={loc} filePath={filePath} setFilePath={setFilePath} handleLoadFile={handleLoadFile} showMessage={showMessage} onClose={closeQuickLoad} />
    </Popover>
  );
});
