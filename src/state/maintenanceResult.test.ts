import { afterEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import type { MaintenanceResult } from '../types/maintenance';
import { receiveMaintenanceResult, takeUnreadResult } from './maintenanceResult';

const result = (over: Partial<MaintenanceResult>): MaintenanceResult => ({
  job: { job: 'reset', target: 'settings' },
  error: null,
  summary: null,
  clear: [],
  interface: { settings: {}, sound: {} },
  ...over,
});

const receive = async (value: MaintenanceResult | null) => {
  invokeMock.mockResolvedValueOnce(value);
  await receiveMaintenanceResult();
};

afterEach(() => {
  localStorage.clear();
  takeUnreadResult();
});

describe('receiveMaintenanceResult', () => {
  it('forgets only the preferences of the part that was reset', async () => {
    localStorage.setItem('auralune_ui_scale', '1.2');
    localStorage.setItem('auralune_replaygain_mode', 'album');
    localStorage.setItem('auralune_onboarding_completed', 'true');
    await receive(result({ clear: ['settings'] }));
    expect(Object.keys(localStorage).toSorted()).toEqual(['auralune_onboarding_completed', 'auralune_replaygain_mode']);
  });

  it('forgets every preference after a full reset', async () => {
    localStorage.setItem('auralune_ui_scale', '1.2');
    localStorage.setItem('auralune_onboarding_completed', 'true');
    localStorage.setItem('auralune_track_key_bpm_4', '{}');
    await receive(result({ clear: ['everything'] }));
    expect(localStorage.length).toBe(0);
  });

  it('takes over listed preferences and no others', async () => {
    localStorage.setItem('auralune_font_size', '18');
    await receive(result({
      interface: {
        settings: { auralune_ui_scale: '1.3', auralune_onboarding_completed: 'false', other: 'x' },
        sound: { auralune_replaygain_mode: 'track' },
      },
    }));
    expect({ ...localStorage }).toEqual({
      auralune_font_size: '18',
      auralune_ui_scale: '1.3',
      auralune_replaygain_mode: 'track',
    });
  });

  it('hands the result over once', async () => {
    await receive(result({ error: 'damaged' }));
    expect(takeUnreadResult()?.error).toBe('damaged');
    expect(takeUnreadResult()).toBeNull();
  });

  it('lets the app start when the backend fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    invokeMock.mockRejectedValueOnce(new Error('no backend'));
    await expect(receiveMaintenanceResult()).resolves.toBeUndefined();
    expect(takeUnreadResult()).toBeNull();
    warn.mockRestore();
  });
});
