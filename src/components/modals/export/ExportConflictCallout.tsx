import { AlertTriangle } from '../../ui/icons';
import { Button, Callout } from '../../ui';
import type { Translations } from '../../../i18n';
import { basenameOf } from '../../../utils/exportPaths';
import { fmt } from '../../../utils/fmt';
import type { ExportConflict } from '../../../utils/transcodeRequest';

interface ExportConflictCalloutProps {
  loc: Translations;
  conflict: ExportConflict;
  onCancel: () => void;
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
export function ExportConflictCallout({ loc, conflict, onCancel, onReplace, onKeepBoth }: ExportConflictCalloutProps) {
  return (
    <Callout
      tone="amber"
      role="alert"
      icon={<AlertTriangle />}
      title={loc.settings.transcodeTargetExistsTitle}
      className="w-full"
    >
      <p className="wrap-anywhere text-fg-secondary">{conflictMessage(loc, conflict)}</p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button autoFocus onClick={onCancel}>
          {loc.common.cancel}
        </Button>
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
      </div>
    </Callout>
  );
}
