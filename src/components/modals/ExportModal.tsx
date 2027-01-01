import { useEffect, useId, useRef } from 'react';
import { FileAudio } from '../ui/icons';
import { Button, ModalBody, ModalFooter, ModalHeader, ModalShell } from '../ui';
import { isRemoteUri } from '../../utils/providerUri';
import { ExportConflictCallout } from './export/ExportConflictCallout';
import { ExportForm, type ExportFormProps } from './export/ExportForm';
import { ExportProgress } from './export/ExportProgress';
import { TranscodeResultPanel } from './export/TranscodeResultPanel';

/** Renders the current track (or any audio file) to Opus, FLAC or WAV, optionally with the DSP chain and an A-B range. */
export function ExportModal(props: ExportFormProps) {
  const { loc, transcode, filePath, onClose } = props;
  const { isTranscoding, lastExportedTrack, exportConflict } = transcode;
  const titleId = useId();

  // The question about an existing file stands in for the export button, which gets the focus back.
  const exportRef = useRef<HTMLButtonElement>(null);
  const hadConflictRef = useRef(false);
  const hasConflict = exportConflict !== null;
  useEffect(() => {
    if (hadConflictRef.current && !hasConflict) exportRef.current?.focus();
    hadConflictRef.current = hasConflict;
  }, [hasConflict]);

  const result = isTranscoding || hasConflict ? null : lastExportedTrack;
  const closeLabel = isTranscoding ? loc.settings.transcodeRunInBackground : result ? loc.common.close : loc.common.cancel;

  return (
    // Escape takes back the question first, then closes the dialog.
    <ModalShell onClose={hasConflict ? transcode.dismissExportConflict : onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.settings.exportOpus}
        icon={<FileAudio size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      {/* Locked while the question is open: its answers belong to the export that was asked for. */}
      <ModalBody inert={hasConflict}>
        <ExportForm {...props} />
      </ModalBody>

      {/* Below the scrolling form, so the state of the export is in view wherever the form is scrolled to. */}
      {(isTranscoding || result) && (
        <div className="shrink-0 px-6 pb-4">
          {isTranscoding && <ExportProgress loc={loc} transcode={transcode} />}
          {result && <TranscodeResultPanel {...props} track={result} />}
        </div>
      )}

      <ModalFooter>
        {exportConflict ? (
          <ExportConflictCallout
            loc={loc}
            conflict={exportConflict}
            onCancel={transcode.dismissExportConflict}
            onReplace={() => void transcode.handleReplaceExportTarget()}
            onKeepBoth={() => void transcode.handleKeepBothExports()}
          />
        ) : (
          <>
            <Button onClick={onClose}>{closeLabel}</Button>
            <Button
              ref={exportRef}
              variant={result ? 'secondary' : 'primary'}
              onClick={transcode.handleTranscode}
              busy={isTranscoding}
              disabled={!transcode.transcodeOutput.trim() || isRemoteUri(filePath)}
            >
              {loc.settings.exportOpus}
            </Button>
          </>
        )}
      </ModalFooter>
    </ModalShell>
  );
}
