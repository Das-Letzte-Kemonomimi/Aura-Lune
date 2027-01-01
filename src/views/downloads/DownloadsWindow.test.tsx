// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { loadLocale } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { DownloadsWindow } from './DownloadsWindow';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)), emit: vi.fn() }));

afterEach(cleanup);

it('speaks the language chosen in the main window', async () => {
  invokeMock.mockImplementation(async (command, args) => {
    if (command === 'get_app_setting') return args.key === 'app_language' ? 'de' : null;
    if (command === 'ytdlp_list_jobs' || command === 'list_themes') return [];
    return null;
  });
  const german = await loadLocale('de');

  render(<DownloadsWindow />);

  expect((await screen.findAllByText(german.downloads.subtitle)).length).toBeGreaterThan(0);
});
