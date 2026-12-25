import type { useTranscodeManager } from '../../hooks/useTranscodeManager';
import type { ExportFormProps } from './export/ExportForm';

export interface ExportModalSource
  extends Pick<
    ExportFormProps,
    | 'language'
    | 'loc'
    | 'currentPlayingTrack'
    | 'status'
    | 'filePath'
    | 'reverbEnabled'
    | 'reverbLevel'
    | 'loopPointA'
    | 'loopPointB'
    | 'currentTrackBookmarks'
    | 'onPlayLibraryTrack'
    | 'onAddTrackToQueue'
    | 'onAddToPlaylist'
    | 'onOpenContainingFolder'
    | 'onShowMessage'
  > {
  transcode: ReturnType<typeof useTranscodeManager>;
  setFilePath: (path: string) => void;
  /** Closes the export dialog; a running render continues in the background. */
  onClose: () => void;
}

/** Builds the export dialog's form props from the transcode manager and the values its host reads from the app contexts. */
export function buildExportFormProps({ transcode, setFilePath, onClose, ...rest }: ExportModalSource): ExportFormProps {
  return {
    ...rest,
    onUseCurrentTrackAsSource: transcode.handleUseCurrentTrackAsSource,
    onFilePathChange: setFilePath,
    isPickingSource: transcode.isPickingSource,
    onPickTranscodeSource: transcode.handlePickTranscodeSource,
    transcodeOutput: transcode.transcodeOutput,
    onTranscodeOutputChange: transcode.setTranscodeOutput,
    isPickingDestination: transcode.isPickingDestination,
    onPickTranscodeDestination: transcode.handlePickTranscodeDestination,
    transcodeFormat: transcode.transcodeFormat,
    onTranscodeFormatChange: transcode.setTranscodeFormat,
    transcodeBitrate: transcode.transcodeBitrate,
    onTranscodeBitrateChange: transcode.setTranscodeBitrate,
    transcodeApplyDsp: transcode.transcodeApplyDsp,
    onTranscodeApplyDspChange: transcode.setTranscodeApplyDsp,
    transcodeApplyRange: transcode.transcodeApplyRange,
    onTranscodeApplyRangeChange: transcode.setTranscodeApplyRange,
    transcodeRangeA: transcode.transcodeRangeA,
    onTranscodeRangeAChange: transcode.setTranscodeRangeA,
    transcodeRangeB: transcode.transcodeRangeB,
    onTranscodeRangeBChange: transcode.setTranscodeRangeB,
    transcodeAutoEnqueue: transcode.transcodeAutoEnqueue,
    onTranscodeAutoEnqueueChange: transcode.setTranscodeAutoEnqueue,
    isTranscoding: transcode.isTranscoding,
    transcodeProgress: transcode.transcodeProgress,
    transcodeElapsedSeconds: transcode.transcodeElapsedSeconds,
    onMinimizeToBackground: onClose,
    onTranscode: transcode.handleTranscode,
    exportConflict: transcode.exportConflict,
    onDismissExportConflict: transcode.dismissExportConflict,
    onReplaceExportTarget: transcode.handleReplaceExportTarget,
    onKeepBothExports: transcode.handleKeepBothExports,
    lastExportedTrack: transcode.lastExportedTrack,
    onDismissLastExported: () => transcode.setLastExportedTrack(null),
  };
}
