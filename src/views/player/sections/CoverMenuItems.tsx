import { MenuItem } from '../../../components/ui';
import { Sparkles, Upload } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { albumForCover } from './playerMoreModel';

export type CoverMenuItemsProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'status'
  | 'albums'
  | 'currentAlbum'
  | 'currentPlayingTrack'
  | 'handleOpenCoverPicker'
  | 'handleUploadCustomCoverDirect'
>;

/** Finds or uploads another cover for the album of the playing song. */
export function CoverMenuItems({
  loc,
  status,
  albums,
  currentAlbum,
  currentPlayingTrack,
  handleOpenCoverPicker,
  handleUploadCustomCoverDirect,
}: CoverMenuItemsProps) {
  return (
    <>
      <MenuItem
        icon={<Sparkles size={16} />}
        title={loc.covers.matchCoverTitle}
        onClick={() => handleOpenCoverPicker(albumForCover(currentAlbum, currentPlayingTrack, albums, status))}
      >
        {loc.covers.matchCover}
      </MenuItem>
      <MenuItem icon={<Upload size={16} />} onClick={() => handleUploadCustomCoverDirect(currentAlbum)}>
        {loc.covers.uploadCustomCover}
      </MenuItem>
    </>
  );
}
