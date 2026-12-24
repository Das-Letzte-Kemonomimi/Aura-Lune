import { beforeEach, vi } from 'vitest';
import { invokeMock } from './ipcMock';
import { resetSettingsSnapshot } from '../api/settings';
import { resetToolsStatusRequest } from '../api/tools';
import { livePlayback } from '../state/livePlayback';
import { clearRecapCache } from '../state/recapCache';
import { resetSettingsData } from '../state/settingsData';
import { resetVisualizerFeed } from '../state/visualizerFeed';
import { setFreezesInBackground, setHostActivity } from '../state/windowActivity';

vi.mock('@tauri-apps/api/core', async () => {
  const { invokeMock: shared } = await import('./ipcMock');
  /** Keeps the handler where tests can call it: `invokeMock.mock.calls[n][1].frames.onmessage`. */
  class Channel<T> {
    onmessage: (message: T) => void;
    constructor(onmessage: (message: T) => void) {
      this.onmessage = onmessage;
    }
  }
  return { invoke: shared, Channel };
});

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  livePlayback.reset();
  resetVisualizerFeed();
  setHostActivity('active');
  setFreezesInBackground(false);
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
