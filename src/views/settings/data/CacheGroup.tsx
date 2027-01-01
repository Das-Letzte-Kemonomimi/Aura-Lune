import { Button, SettingRow, SettingsGroup } from '../../../components/ui';
import { useRunningAction } from '../../../hooks/useRunningAction';
import type { CacheKind } from '../../../types/maintenance';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import type { RepairGroupProps } from './RepairGroup';

const CACHES: readonly CacheKind[] = ['thumbnails', 'streams'];

/** Files the app makes or loads again by itself, so emptying them only frees space. */
export function CacheGroup({ loc, busy, isLibraryBusy, tools }: RepairGroupProps) {
  const { repair: t } = loc;
  const { run, buttonState } = useRunningAction<CacheKind>(busy || isLibraryBusy);
  return (
    <SettingsGroup label={t.cacheTitle}>
      {CACHES.map((kind) => {
        const { title, desc } = t.caches[kind];
        const size = tools.cacheSizes[kind];
        const state = buttonState(kind);
        return (
          <SettingRow
            key={kind}
            compact
            title={title}
            description={size === undefined ? desc : `${formatBytes(size)} · ${desc}`}
            control={
              <Button
                size="sm"
                aria-label={fmt(t.clearLabel, title)}
                busy={state.busy}
                disabled={state.disabled || (!size && !state.busy)}
                onClick={() => void run(kind, () => tools.clearCache(kind))}
              >
                {t.clearButton}
              </Button>
            }
          />
        );
      })}
    </SettingsGroup>
  );
}
