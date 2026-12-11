import { describe, expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { toolsStatus } from '../test/toolsFixtures';
import { primeSettingsData } from './primeSettingsData';
import { providersStore, toolsStatusStore } from './settingsData';

describe('primeSettingsData', () => {
  it('fills the stores, skipping whatever fails', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') throw new Error('database is locked');
      if (cmd === 'tools_get_status') return toolsStatus('managed', 'system');
      return null;
    });

    await primeSettingsData();

    expect(providersStore.get()).toBeNull();
    expect(toolsStatusStore.get()?.yt_dlp.source).toBe('managed');
  });

  it('does not overwrite data a view has already loaded', async () => {
    const loaded = toolsStatus('system', 'system');
    toolsStatusStore.set(loaded);
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'tools_get_status' ? toolsStatus('missing', 'missing') : null,
    );

    await primeSettingsData();

    expect(toolsStatusStore.get()).toBe(loaded);
  });
});
