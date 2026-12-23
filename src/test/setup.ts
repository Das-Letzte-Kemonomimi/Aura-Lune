import { beforeEach, vi } from 'vitest';
import { invokeMock } from './ipcMock';
import { resetSettingsSnapshot } from '../api/settings';
import { resetToolsStatusRequest } from '../api/tools';
import { livePlayback } from '../state/livePlayback';
import { clearRecapCache } from '../state/recapCache';
import { resetSettingsData } from '../state/settingsData';

vi.mock('@tauri-apps/api/core', async () => {
  const { invokeMock: shared } = await import('./ipcMock');
  return { invoke: shared };
});

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  livePlayback.reset();
  resetSettingsData();
  resetSettingsSnapshot();
  resetToolsStatusRequest();
  clearRecapCache();
});

// Tests fire pointer events without a real pointer, which jsdom refuses to capture.
// Model tests run without a DOM, so there is no Element there.
if (typeof Element !== 'undefined') {
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
}
