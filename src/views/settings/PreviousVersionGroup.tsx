import { useState } from 'react';
import { Button, ConfirmDialog, ProgressBar, SettingRow, SettingsGroup } from '../../components/ui';
import { History } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import type { UpdateProgress } from '../../types/updates';
import { fmt } from '../../utils/fmt';
import { downloadPercent } from './downloadPercent';

export interface PreviousVersionGroupProps {
  loc: Translations;
  /** The older version that is being installed, if one is. */
  installingVersion: string | null;
  progress: UpdateProgress | null;
  disabled: boolean;
  onFind: () => Promise<string | null | undefined>;
  onInstall: (version: string) => void;
}

/** Goes back to the release before the running one, after a question that names it. */
export function PreviousVersionGroup({
  loc,
  installingVersion,
  progress,
  disabled,
  onFind,
  onInstall,
}: PreviousVersionGroupProps) {
  const t = loc.updates;
  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<string | null>(null);
  const [none, setNone] = useState(false);
  const percent = downloadPercent(progress);

  const find = async () => {
    setNone(false);
    setSearching(true);
    const version = await onFind();
    setSearching(false);
    if (version) setFound(version);
    setNone(version === null);
  };

  return (
    <SettingsGroup label={t.previousTitle}>
      <SettingRow
        compact
        title={t.previousRow}
        description={none ? t.previousNone : t.previousDesc}
        control={
          <Button onClick={() => void find()} disabled={disabled || searching}>
            <History /> {searching ? t.checking : t.previousButton}
          </Button>
        }
      />
      {installingVersion && (
        <div className="px-4 py-3">
          <div className="mb-1 text-ui">{fmt(t.previousDownloading, installingVersion, percent)}</div>
          <ProgressBar value={percent} label={fmt(t.previousDownloading, installingVersion, percent)} />
        </div>
      )}
      <ConfirmDialog
        open={found !== null && !disabled}
        onClose={() => setFound(null)}
        onConfirm={() => {
          if (found) onInstall(found);
          setFound(null);
        }}
        title={fmt(t.previousConfirmTitle, found ?? '')}
        message={t.previousConfirm}
        confirmLabel={t.install}
        cancelLabel={loc.common.cancel}
        icon={<History />}
        tone="amber"
        confirmVariant="primary"
      />
    </SettingsGroup>
  );
}
