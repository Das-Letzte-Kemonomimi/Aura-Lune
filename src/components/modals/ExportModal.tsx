import React, { useId } from 'react';
import { FileAudio } from '../ui/icons';
import { ModalBody, ModalHeader, ModalShell } from '../ui';
import { ExportForm, type ExportFormProps } from './export/ExportForm';

export interface ExportModalProps {
  onClose: () => void;
  form: ExportFormProps;
}

/** Renders the current track (or any audio file) to Opus, FLAC or WAV, optionally with the DSP chain and an A-B range. */
export const ExportModal: React.FC<ExportModalProps> = ({ onClose, form }) => {
  const titleId = useId();
  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={form.loc.settings.exportOpus}
        icon={<FileAudio size={20} />}
        tone="cyan"
        onClose={onClose}
        closeLabel={form.loc.common.close}
      />
      <ModalBody>
        <ExportForm {...form} />
      </ModalBody>
    </ModalShell>
  );
};
