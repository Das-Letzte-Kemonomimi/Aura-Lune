import { useState } from 'react';
import { Button, ConfirmDialog, SettingRow, SettingsGroup } from '../../components/ui';
import { History } from '../../components/ui/icons';
import type { UpdateManager } from '../../hooks/useUpdateManager';
import type { Translations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import { DownloadProgress } from './DownloadProgress';

type PreviousSearch = { state: 'idle' | 'searching' | 'none' } | { state: 'found'; version: string };

/** Goes back to the release before the running one, after a question that names it. */
export function PreviousVersionGroup({ loc, updates }: { loc: Translations; updates: UpdateManager }) {
  const installingVersion = updates.installing ? updates.previousVersion : null;
  const disabled = updates.checking || updates.installing;
  const t = loc.updates;
  const [search, setSearch] = useState<PreviousSearch>({ state: 'idle' });

  const find = async () => {
    setSearch({ state: 'searching' });
    const version = await updates.findPrevious();
    if (version) setSearch({ state: 'found', version });
    else setSearch({ state: version === null ? 'none' : 'idle' });
  };

  return (
    <SettingsGroup label={t.previousTitle}>
      <SettingRow
        compact
        title={t.previousRow}
        description={search.state === 'none' ? t.previousNone : t.previousDesc}
        control={
          <Button onClick={() => void find()} disabled={disabled || search.state === 'searching'}>
            <History /> {search.state === 'searching' ? t.checking : t.previousButton}
          </Button>
        }
      />
      {installingVersion && (
        <div className="px-4 py-3">
          <DownloadProgress
            progress={updates.progress}
            describe={(percent) => fmt(t.previousDownloading, installingVersion, percent)}
          />
        </div>
      )}
      {search.state === 'found' && !disabled && (
        <ConfirmDialog
          open
          onClose={() => setSearch({ state: 'idle' })}
          onConfirm={() => {
            void updates.installPrevious(search.version);
            setSearch({ state: 'idle' });
          }}
          title={fmt(t.previousConfirmTitle, search.version)}
          message={t.previousConfirm}
          confirmLabel={t.install}
          cancelLabel={loc.common.cancel}
          icon={<History />}
          tone="amber"
          confirmVariant="primary"
        />
      )}
    </SettingsGroup>
  );
}
