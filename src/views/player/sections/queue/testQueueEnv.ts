import { vi } from 'vitest';
import { getTranslations } from '../../../../i18n';
import { buildQueueTrackLookup } from '../../queueTrackMeta';
import type { QueueCellEnv } from './queueColumnCells';

/** Cell inputs for tests of queue rows: an empty library and mocked row actions. */
export function makeQueueEnv() {
  const actions = {
    click: vi.fn(),
    toggleSelected: vi.fn(),
    startDrag: vi.fn(),
    playNext: vi.fn(),
    remove: vi.fn(),
    openFolder: vi.fn(),
    openMenu: vi.fn(),
  };
  const env: QueueCellEnv = {
    loc: getTranslations('en'),
    relativeLabels: { never: '', justNow: '', minutesAgo: '', hoursAgo: '', daysAgo: '', oneDayAgo: '' },
    listenUnits: { hours: 'h', mins: 'm', secs: 's' },
    nowSec: 1_800_000_000,
    lookup: buildQueueTrackLookup([], []),
    providerMetaByUri: {},
    actions,
  };
  return { env, actions };
}
