// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { resolveSearchCopy } from '../search/searchCopy';
import { ProvidersSettingsView } from './ProvidersSettingsView';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }));

afterEach(cleanup);

it('does not claim the cache was emptied when that failed', async () => {
  invokeMock.mockImplementation(async (command) => {
    if (command === 'search_providers_list') return [];
    if (command === 'search_clear_stream_cache') throw new Error('disk is read-only');
    return null;
  });
  const loc = getTranslations('en');
  const showMessage = vi.fn();
  render(<ProvidersSettingsView loc={loc} showMessage={showMessage} />);

  fireEvent.click(await screen.findByRole('button', { name: resolveSearchCopy(loc).clearCacheBtn }));

  await waitFor(() => expect(showMessage).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(showMessage.mock.calls).toEqual([['disk is read-only', true]]);
});
