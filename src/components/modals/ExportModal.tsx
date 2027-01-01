import { useId } from 'react';
import { FileAudio } from '../ui/icons';
import { ModalBody, ModalHeader, ModalShell } from '../ui';
import { ExportForm, type ExportFormProps } from './export/ExportForm';

/** Renders the current track (or any audio file) to Opus, FLAC or WAV, optionally with the DSP chain and an A-B range. */
export function ExportModal(props: ExportFormProps) {
  const { loc, onClose } = props;
  const titleId = useId();
  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.settings.exportOpus}
        icon={<FileAudio size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      <ModalBody>
        <ExportForm {...props} />
      </ModalBody>
    </ModalShell>
  );
}
