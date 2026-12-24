import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { receiveMaintenanceResult } from '../state/maintenanceResult';
import { invokeMock } from '../test/ipcMock';
import type { MaintenanceResult } from '../types/maintenance';
import { fmt } from '../utils/fmt';
import { useMaintenanceNotice } from './useMaintenanceNotice';

const loc = getTranslations('en');

async function noticeFor(over: Partial<MaintenanceResult>) {
  invokeMock.mockResolvedValueOnce({
    job: { job: 'restore_copy', file_name: 'safety-1.db' },
    error: null,
    summary: null,
    clear: [],
    interface: { settings: {}, sound: {} },
    ...over,
  });
  await receiveMaintenanceResult();
  const showMessage = vi.fn();
  const { rerender } = renderHook(({ ready }) => useMaintenanceNotice(showMessage, loc, ready), {
    initialProps: { ready: false },
  });
  expect(showMessage).not.toHaveBeenCalled();
  rerender({ ready: true });
  rerender({ ready: true });
  expect(showMessage).toHaveBeenCalledTimes(1);
  return showMessage.mock.calls[0].slice(0, 2);
}

describe('useMaintenanceNotice', () => {
  it('names the part that was reset', async () => {
    expect(await noticeFor({ job: { job: 'reset', target: 'sound' } })).toEqual([
      fmt(loc.maintenance.resetDone, loc.backup.parts.sound.title),
      false,
    ]);
  });

  it('counts what a restored backup left open', async () => {
    const job = { job: 'restore_backup', file_name: 'x', parts: ['settings'], mode: 'add' } as const;
    const [text] = await noticeFor({
      job: { ...job, parts: [...job.parts] },
      summary: { songs_matched: 1, songs_waiting: 4, skipped: 0 },
    });
    expect(text).toBe(`${loc.backup.restored} ${fmt(loc.backup.restoredWaiting, 4)}`);
  });

  it('reports a failure as an error', async () => {
    expect(await noticeFor({ error: 'damaged' })).toEqual([fmt(loc.maintenance.failed, 'damaged'), true]);
  });
});
