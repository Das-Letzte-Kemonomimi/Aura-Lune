import { useId, type MouseEvent } from 'react';
import { ShieldCheck, Music, FolderOpen, Save, ArrowRight, ListPlus } from '../../ui/icons';
import {
  Button,
  Callout,
  Card,
  FieldLabel,
  ProgressBar,
  SectionHeader,
  SegmentedControl,
  SliderRow,
  Spinner,
  TextField,
  ToggleCard,
} from '../../ui';
import type { useTranscodeManager } from '../../../hooks/useTranscodeManager';
import type { Translations } from '../../../i18n';
import type { PlaybackStatus, TrackRecord, TrackBookmarkDto } from '../../../types/player';
import { formatTime } from '../../../utils/timeFormat';
import { ExportConflictDialog } from './ExportConflictDialog';
import { TranscodeResultPanel } from './TranscodeResultPanel';
import { TranscodeRangeOption } from './TranscodeRangeOption';
import { TranscodeDspOption } from './TranscodeDspOption';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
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
  onAddToPlaylist: (track: TrackRecord) => void;
  onOpenContainingFolder: (path: string, e: MouseEvent) => void;
  onShowMessage: (message: string) => void;
  /** Closes the export dialog; a running render continues in the background. */
  onClose: () => void;
}

const FORMATS = ['Opus', 'Flac', 'Wav'] as const;

export function ExportForm(props: ExportFormProps) {
  const { loc, transcode, currentPlayingTrack, status, filePath, onFilePathChange, onClose } = props;
  const { isPickingSource, isPickingDestination, isTranscoding, lastExportedTrack, exportConflict } = transcode;
  const id = useId();
  const isRemoteSource = isRemoteUri(filePath);
  const percent = Math.round(transcode.transcodeProgress?.percent ?? 0);
  const formatLabels = { Opus: 'Ogg Opus', Flac: loc.settings.losslessFlac, Wav: loc.settings.wavPcm };

  return (
    <div className="flex flex-col gap-4">
      {/* Safety banner */}
      <Callout tone="green" icon={<ShieldCheck size={20} />}>
        <strong className="text-sm text-accent-green">{loc.settings.transcodeIntegrity}</strong>
        <p className="text-ui text-fg-secondary">{loc.settings.transcodeIntegrityDesc}</p>
      </Callout>

      <Card className="flex flex-col gap-4">
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <FieldLabel htmlFor={`${id}-source`} className="mb-0">
              {loc.settings.sourceFile}
            </FieldLabel>
            {(currentPlayingTrack?.path || status.current_track?.uri) && (
              <Button variant="secondary" size="sm" onClick={transcode.handleUseCurrentTrackAsSource}>
                <Music />
                {loc.settings.useCurrentTrack}
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <TextField id={`${id}-source`} mono value={filePath} onChange={(e) => onFilePathChange(e.target.value)} />
            <Button disabled={isPickingSource} onClick={transcode.handlePickTranscodeSource} title={loc.settings.chooseSource}>
              {isPickingSource ? <Spinner size="sm" /> : <FolderOpen />}
              {loc.settings.chooseFile}
            </Button>
          </div>
          {isRemoteSource && (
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
              disabled={isPickingDestination}
              onClick={transcode.handlePickTranscodeDestination}
              title={loc.settings.chooseDestination}
            >
              {isPickingDestination ? <Spinner size="sm" /> : <Save />}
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
        icon={<ListPlus size={20} />}
        title={loc.settings.transcodeAutoEnqueue}
        checked={transcode.transcodeAutoEnqueue}
        onChange={transcode.setTranscodeAutoEnqueue}
      />

      {/* Background rendering progress */}
      {isTranscoding && (
        <Card highlight="pink" className="flex flex-col gap-3 motion-safe:animate-fade-in">
          <SectionHeader
            icon={<Spinner />}
            title={loc.settings.transcodeRendering}
            description={loc.settings.transcodeGstreamerBgDesc}
            actions={
              <>
                <span className="font-mono text-ui text-fg-muted">
                  {formatTime(transcode.transcodeElapsedSeconds * 1000)}
                </span>
                <span className="font-mono text-md font-extrabold text-fg">{percent}%</span>
              </>
            }
          />
          <ProgressBar
            value={percent > 0 ? Math.max(3, percent) : 12}
            label={loc.settings.transcodeRendering}
            className={cn(percent === 0 && 'motion-safe:animate-pulse')}
          />
          <div className="flex justify-end">
            <Button variant="secondary" size="sm" onClick={onClose}>
              <ArrowRight />
              {loc.settings.transcodeRunInBackground}
            </Button>
          </div>
        </Card>
      )}

      <Button
        variant="primary"
        size="lg"
        onClick={transcode.handleTranscode}
        disabled={isTranscoding || !transcode.transcodeOutput.trim() || isRemoteSource}
        className="w-full py-3.5"
      >
        {isTranscoding && <Spinner size="md" />}
        {isTranscoding ? fmt(loc.settings.transcodeRenderingProgress, percent) : loc.settings.exportOpus}
      </Button>

      {/* Actions after a successful render */}
      {lastExportedTrack && <TranscodeResultPanel {...props} track={lastExportedTrack} />}

      {exportConflict && (
        <ExportConflictDialog
          loc={loc}
          conflict={exportConflict}
          onClose={transcode.dismissExportConflict}
          onReplace={() => void transcode.handleReplaceExportTarget()}
          onKeepBoth={() => void transcode.handleKeepBothExports()}
        />
      )}
    </div>
  );
}
