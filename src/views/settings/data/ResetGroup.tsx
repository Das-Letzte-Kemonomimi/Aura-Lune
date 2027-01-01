import { useState } from 'react';
import { Button, SettingRow, SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { ResetAction } from '../../../types/maintenance';
import { ResetStep } from './ResetStep';
import { resetText } from './resetText';

const ACTIONS: readonly ResetAction[] = [
  'rebuild',
  'plays',
  'favourites',
  'playlists',
  'sound',
  'themes',
  'settings',
  'everything',
];

export interface ResetGroupProps {
  loc: Translations;
  /** An action of the page is running. */
  busy: boolean;
  /** The library is being scanned, so no reset can start. */
  isLibraryBusy: boolean;
  /** Resolves to whether the reset was carried out; a rebuild also says when it begins. */
  onReset: (action: ResetAction, backupFirst: boolean, onRebuildStart: () => void) => Promise<boolean>;
}

/** Everything that can be set back to the start, each behind a question. */
export function ResetGroup({ loc, busy, isLibraryBusy, onReset }: ResetGroupProps) {
  const [asking, setAsking] = useState<ResetAction | null>(null);
  const { maintenance: t } = loc;

  const close = () => setAsking(null);
  const confirm = async (action: ResetAction, backupFirst: boolean) => {
    if (await onReset(action, backupFirst, close)) close();
  };

  return (
    <>
      <SettingsGroup label={t.title}>
        {ACTIONS.map((action) => {
          const { title, heading, desc } = resetText(action, loc);
          return (
            <SettingRow
              key={action}
              compact
              title={title}
              description={desc}
              control={
                <Button
                  size="sm"
                  variant={action === 'everything' ? 'danger' : 'secondary'}
                  aria-label={heading}
                  disabled={busy || isLibraryBusy}
                  onClick={() => setAsking(action)}
                >
                  {action === 'rebuild' ? t.rebuildButton : t.resetButton}
                </Button>
              }
            />
          );
        })}
      </SettingsGroup>
      {asking && (
        <ResetStep
          key={asking}
          loc={loc}
          action={asking}
          busy={busy}
          isLibraryBusy={isLibraryBusy}
          onBack={close}
          onConfirm={(backupFirst) => void confirm(asking, backupFirst)}
        />
      )}
    </>
  );
}
