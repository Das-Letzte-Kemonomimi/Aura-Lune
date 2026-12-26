import { Button, SettingRow, SettingsGroup } from '../../../components/ui';
import type { CacheKind } from '../../../types/maintenance';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import type { RepairGroupProps } from './RepairGroup';

const CACHES: readonly CacheKind[] = ['thumbnails', 'streams'];

/** Files the app makes or loads again by itself, so emptying them only frees space. */
export function CacheGroup({ loc, busy, tools }: RepairGroupProps) {
  const { repair: t } = loc;
  return (
    <SettingsGroup label={t.cacheTitle}>
      {CACHES.map((kind) => {
        const { title, desc } = t.caches[kind];
        const size = tools.cacheSizes[kind];
        return (
          <SettingRow
            key={kind}
            compact
            title={title}
            description={size === undefined ? desc : `${formatBytes(size)} · ${desc}`}
            control={
              <Button
                aria-label={fmt(t.clearLabel, title)}
                disabled={busy || !size}
                onClick={() => void tools.clearCache(kind)}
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
