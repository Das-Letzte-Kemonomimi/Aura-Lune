import { useState } from 'react';
import { Button, SettingRow, SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { ResetAction } from '../../../types/maintenance';
import { ResetDialog } from './ResetDialog';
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
  busy: boolean;
  /** Resolves to whether the reset was carried out. */
  onReset: (action: ResetAction, backupFirst: boolean) => Promise<boolean>;
}

/** Everything that can be set back to the start, each behind a question. */
export function ResetGroup({ loc, busy, onReset }: ResetGroupProps) {
  const [asking, setAsking] = useState<ResetAction | null>(null);
  const { maintenance: t } = loc;

  const confirm = async (action: ResetAction, backupFirst: boolean) => {
    if (await onReset(action, backupFirst)) setAsking(null);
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
                  variant={action === 'everything' ? 'danger' : 'secondary'}
                  aria-label={heading}
                  disabled={busy}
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
        <ResetDialog
          key={asking}
          loc={loc}
          action={asking}
          busy={busy}
          onClose={() => setAsking(null)}
          onConfirm={(backupFirst) => void confirm(asking, backupFirst)}
        />
      )}
    </>
  );
}
