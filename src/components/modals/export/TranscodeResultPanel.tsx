import { useCallback, useRef, useState } from 'react';
import type { TrackRecord } from '../../../types/library';
import { FolderOpen, X, Play, Plus, ListPlus } from '../../ui/icons';
import { Button, Card, DoneCheck, IconButton, Popover, SectionHeader } from '../../ui';
import { PlaylistPicker } from '../PlaylistPicker';
import type { ExportFormProps } from './ExportForm';

/** What to do with the file that was just rendered. */
export function TranscodeResultPanel({
  track,
  loc,
  transcode,
  playlists,
  albums,
  onAddToPlaylist,
  onCreatePlaylist,
  onAddTrackToQueue,
  onOpenContainingFolder,
  onPlayLibraryTrack,
}: ExportFormProps & { track: TrackRecord }) {
  const [picking, setPicking] = useState(false);
  const pickRef = useRef<HTMLButtonElement>(null);
  const closePicker = useCallback(() => setPicking(false), []);
  const leavePicker = () => {
    closePicker();
    pickRef.current?.focus();
  };

  return (
    <Card padding="sm" highlight="green" className="flex flex-col gap-3">
      <SectionHeader
        icon={<DoneCheck done />}
        tone="green"
        title={loc.settings.transcodeCompletedTitle}
        description={<span className="font-mono break-all">{track.path}</span>}
        actions={
          <IconButton label={loc.common.close} size="sm" onClick={() => transcode.setLastExportedTrack(null)}>
            <X />
          </IconButton>
        }
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => onPlayLibraryTrack(track)}>
          <Play fill="currentColor" />
          {loc.settings.playRenderedNow}
        </Button>
        <Button onClick={(e) => onAddTrackToQueue(track, e)}>
          <Plus />
          {loc.settings.addRenderedToQueue}
        </Button>
        <Popover
          open={picking}
          onClose={closePicker}
          fixed
          role="dialog"
          label={loc.playlists.addToTitle}
          maxHeightPx={440}
          className="w-96 gap-3 p-3"
          trigger={
            <Button ref={pickRef} aria-haspopup="dialog" aria-expanded={picking} onClick={() => setPicking((open) => !open)}>
              <ListPlus />
              {loc.playlists.addToTitle}
            </Button>
          }
        >
          <PlaylistPicker
            trackIds={[track.id]}
            playlists={playlists}
            albums={albums}
            onSelectPlaylist={(playlistId) => onAddToPlaylist(playlistId, track.id)}
            onCreateAndAdd={onCreatePlaylist}
            onAdded={leavePicker}
            loc={loc}
          />
        </Popover>
        <Button onClick={(e) => onOpenContainingFolder(track.path, e)}>
          <FolderOpen />
          {loc.settings.openRenderedFolder}
        </Button>
      </div>
    </Card>
  );
}
