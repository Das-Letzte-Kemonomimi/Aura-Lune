import { useId, type MouseEvent } from 'react';
import { Music, FolderOpen, Save, ListPlus } from '../../ui/icons';
import {
  Button,
  Callout,
  Card,
  FieldLabel,
  SegmentedControl,
  SliderRow,
  TextField,
  ToggleCard,
} from '../../ui';
import type { useTranscodeManager } from '../../../hooks/useTranscodeManager';
import type { Translations } from '../../../i18n';
import type { AlbumRecord, PlaybackStatus, TrackRecord, TrackBookmarkDto } from '../../../types/player';
import type { Playlist } from '../../../types/playlist';
import { TranscodeRangeOption } from './TranscodeRangeOption';
import { TranscodeDspOption } from './TranscodeDspOption';
import { isRemoteUri } from '../../../utils/providerUri';

export interface ExportFormProps {
  loc: Translations;
  transcode: ReturnType<typeof useTranscodeManager>;
  currentPlayingTrack: TrackRecord | null;
  status: PlaybackStatus;
  filePath: string;
  onFilePathChange: (path: string) => void;
  reverbEnabled: boolean;
  reverbLevel: number;
  loopPointA: number | null;
  loopPointB: number | null;
  currentTrackBookmarks: TrackBookmarkDto[];
  onPlayLibraryTrack: (track: TrackRecord) => void;
  onAddTrackToQueue: (track: TrackRecord, e: MouseEvent) => void;
  playlists: Playlist[];
  albums: AlbumRecord[];
  onAddToPlaylist: (playlistId: number, trackId: number) => Promise<boolean>;
  onCreatePlaylist: (name: string, trackIds: number[]) => Promise<boolean>;
  onOpenContainingFolder: (path: string, e: MouseEvent) => void;
  onShowMessage: (message: string) => void;
  /** Closes the export dialog; a running render continues in the background. */
  onClose: () => void;
}

const FORMATS = ['Opus', 'Flac', 'Wav'] as const;

/** What to export, where to and how. */
export function ExportForm(props: ExportFormProps) {
  const { loc, transcode, currentPlayingTrack, status, filePath, onFilePathChange } = props;
  const id = useId();
  const formatLabels = { Opus: 'Ogg Opus', Flac: loc.settings.losslessFlac, Wav: loc.settings.wavPcm };

  return (
    <>
      <p className="text-xs text-fg-muted">{loc.settings.transcodeIntegrityDesc}</p>

      <Card className="flex flex-col gap-4">
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <FieldLabel htmlFor={`${id}-source`} className="mb-0">
              {loc.settings.sourceFile}
            </FieldLabel>
            {(currentPlayingTrack?.path || status.current_track?.uri) && (
              <Button size="sm" onClick={transcode.handleUseCurrentTrackAsSource}>
                <Music />
                {loc.settings.useCurrentTrack}
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <TextField id={`${id}-source`} mono value={filePath} onChange={(e) => onFilePathChange(e.target.value)} />
            <Button busy={transcode.isPickingSource} onClick={transcode.handlePickTranscodeSource} title={loc.settings.chooseSource}>
              <FolderOpen />
              {loc.settings.chooseFile}
            </Button>
          </div>
          {isRemoteUri(filePath) && (
            <Callout tone="amber" className="mt-2">
              {loc.common.needsLocalFile}
            </Callout>
          )}
        </div>

        <div>
          <FieldLabel htmlFor={`${id}-output`}>{loc.settings.outputFile}</FieldLabel>
          <div className="flex gap-2">
            <TextField
              id={`${id}-output`}
              mono
              value={transcode.transcodeOutput}
              onChange={(e) => transcode.setTranscodeOutput(e.target.value)}
            />
            <Button
              busy={transcode.isPickingDestination}
              onClick={transcode.handlePickTranscodeDestination}
              title={loc.settings.chooseDestination}
            >
              <Save />
              {loc.settings.chooseDestination}
            </Button>
          </div>
        </div>

        <div>
          <FieldLabel>{loc.settings.targetFormat}</FieldLabel>
          <SegmentedControl
            label={loc.settings.targetFormat}
            items={FORMATS.map((f) => ({ value: f, label: formatLabels[f] }))}
            value={transcode.transcodeFormat}
            onChange={transcode.setTranscodeFormat}
          />
        </div>

        {transcode.transcodeFormat === 'Opus' && (
          <SliderRow
            label={loc.settings.opusBitrate}
            min={64}
            max={320}
            step={32}
            value={transcode.transcodeBitrate}
            format={(v) => `${v} kbps`}
            onChange={transcode.setTranscodeBitrate}
          />
        )}
      </Card>

      {/* DSP option: Nightcore / Slowed / Pitch / Reverb / EQ */}
      <TranscodeDspOption {...props} />

      {/* Trim to the A and B markers */}
      <TranscodeRangeOption {...props} />

      {/* Add the rendered file to the queue automatically */}
      <ToggleCard
        icon={<ListPlus />}
        title={loc.settings.transcodeAutoEnqueue}
        checked={transcode.transcodeAutoEnqueue}
        onChange={transcode.setTranscodeAutoEnqueue}
      />
    </>
  );
}
