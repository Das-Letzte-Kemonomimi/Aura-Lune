import { afterEach, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { saveBackup } from './useBackupManager';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('names the backup after the local day', async () => {
  vi.useFakeTimers();
  // Half past midnight in a zone two hours ahead of UTC, wherever the test runs.
  vi.setSystemTime(new Date('2026-03-04T22:30:00Z'));
  vi.spyOn(Date.prototype, 'getFullYear').mockReturnValue(2026);
  vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(2);
  vi.spyOn(Date.prototype, 'getDate').mockReturnValue(5);
  invokeMock.mockResolvedValue(null);

  expect(await saveBackup([])).toBeNull();
  expect(invokeMock).toHaveBeenCalledWith('pick_save_destination', {
    defaultName: 'aura-lune-2026-03-05.auralune-backup',
    extension: 'auralune-backup',
  });
});
