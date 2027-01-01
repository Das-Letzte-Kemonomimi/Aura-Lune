import type { TrackRecord } from '../../../types/library';
import { FolderOpen, CheckCircle, X, Play, Plus, ListPlus } from '../../ui/icons';
import { Button, Card, IconButton, SectionHeader } from '../../ui';
import type { ExportFormProps } from './ExportForm';

/** What to do with the file that was just rendered. */
export function TranscodeResultPanel({
  track,
  loc,
  transcode,
  onAddToPlaylist,
  onAddTrackToQueue,
  onOpenContainingFolder,
  onPlayLibraryTrack,
}: ExportFormProps & { track: TrackRecord }) {
  return (
    <Card highlight="green" className="flex flex-col gap-3">
      <SectionHeader
        icon={<CheckCircle size={20} />}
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
        <Button onClick={() => onAddToPlaylist(track)}>
          <ListPlus />
          {loc.settings.addRenderedToPlaylist}
        </Button>
        <Button onClick={(e) => onOpenContainingFolder(track.path, e)}>
          <FolderOpen />
          {loc.settings.openRenderedFolder}
        </Button>
      </div>
    </Card>
  );
}
