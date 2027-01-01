import { useState } from 'react';
import { Button, SettingRow, SettingsGroup } from '../../components/ui';
import { History } from '../../components/ui/icons';
import type { UpdateManager } from '../../hooks/useUpdateManager';
import type { Translations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import { DownloadProgress } from './DownloadProgress';

type PreviousSearch = { state: 'idle' | 'searching' | 'none' | 'cancelled' } | { state: 'found'; version: string };

/** Goes back to the release before the running one, after a question in the same row that names it. */
export function PreviousVersionGroup({ loc, updates }: { loc: Translations; updates: UpdateManager }) {
  const installingVersion = updates.installing ? updates.previousVersion : null;
  const t = loc.updates;
  const [search, setSearch] = useState<PreviousSearch>({ state: 'idle' });
  const found = search.state === 'found' ? search.version : null;

  const find = async () => {
    setSearch({ state: 'searching' });
    const version = await updates.findPrevious();
    if (version) setSearch({ state: 'found', version });
    else setSearch({ state: version === null ? 'none' : 'idle' });
  };
  const install = (version: string) => {
    setSearch({ state: 'idle' });
    void updates.installPrevious(version);
  };

  return (
    <SettingsGroup label={t.previousTitle}>
      <SettingRow
        compact
        title={found ? fmt(t.previousConfirmTitle, found) : t.previousRow}
        description={found ? t.previousConfirm : search.state === 'none' ? t.previousNone : t.previousDesc}
        control={
          found ? (
            <div className="flex gap-2">
              {/* Takes the focus, so a second press of the search button does not install. */}
              <Button size="sm" autoFocus onClick={() => setSearch({ state: 'cancelled' })}>
                {loc.common.cancel}
              </Button>
              <Button size="sm" disabled={updates.checking || updates.installing} onClick={() => install(found)}>
                <History /> {t.install}
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              autoFocus={search.state === 'cancelled'}
              busy={search.state === 'searching'}
              disabled={updates.checking || updates.installing}
              onClick={() => void find()}
            >
              <History /> {t.previousButton}
            </Button>
          )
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
    </SettingsGroup>
  );
}
