import React, { useId } from 'react';
import { AlertTriangle } from '../../ui/icons';
import { Button, ModalBody, ModalFooter, ModalHeader, ModalShell } from '../../ui';
import type { Translations } from '../../../i18n';
import { basenameOf } from '../../../utils/exportPaths';
import { fmt } from '../../../utils/fmt';
import type { ExportConflict } from '../../../utils/transcodeRequest';

export interface ExportConflictDialogProps {
  loc: Translations;
  conflict: ExportConflict;
  onClose: () => void;
  onReplace: () => void;
  onKeepBoth: () => void;
}

function conflictMessage({ settings }: Translations, { path, freePath, replaceable }: ExportConflict): string {
  const name = basenameOf(path);
  if (freePath === null) {
    return fmt(replaceable ? settings.transcodeTargetExistsOnly : settings.transcodeTargetProtectedOnly, name);
  }
  return fmt(replaceable ? settings.transcodeTargetExists : settings.transcodeTargetProtected, name, basenameOf(freePath));
}

/** Asks what to do about a file at the output path. One that must be kept can only be kept. */
export const ExportConflictDialog: React.FC<ExportConflictDialogProps> = ({
  loc,
  conflict,
  onClose,
  onReplace,
  onKeepBoth,
}) => {
  const titleId = useId();
  return (
    <ModalShell onClose={onClose} layer="tool" size="sm" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.settings.transcodeTargetExistsTitle}
        icon={<AlertTriangle size={18} />}
        tone="amber"
        onClose={onClose}
        closeLabel={loc.common.cancel}
      />
      <ModalBody>
        <p className="text-ui wrap-anywhere text-fg-secondary">{conflictMessage(loc, conflict)}</p>
      </ModalBody>
      <ModalFooter>
        <Button onClick={onClose}>{loc.common.cancel}</Button>
        {conflict.replaceable && (
          <Button variant="danger" onClick={onReplace}>
            {loc.settings.transcodeReplaceFile}
          </Button>
        )}
        {conflict.freePath !== null && (
          <Button variant="primary" onClick={onKeepBoth}>
            {loc.settings.transcodeKeepBoth}
          </Button>
        )}
      </ModalFooter>
    </ModalShell>
  );
};
