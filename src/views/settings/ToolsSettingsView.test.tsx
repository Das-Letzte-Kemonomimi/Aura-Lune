import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (event: { payload: unknown }) => void) => {
    listeners.set(name, cb);
    return () => listeners.delete(name);
  }),
}));

import { getTranslations } from '../../i18n';
import { TOOL_INSTALL_PROGRESS_EVENT, TOOLS_UPDATED_EVENT } from '../../api/tools';
import { invokeMock } from '../../test/ipcMock';
import { toolStatus, toolsStatus } from '../../test/toolsFixtures';
import type { ExternalToolsStatus } from '../../types/tools';
import { ToolsSettingsView } from './ToolsSettingsView';

const loc = getTranslations('en');

function mockBackend(initial: ExternalToolsStatus, afterInstall?: ExternalToolsStatus) {
  let current = initial;
  let finishInstall: (() => void) | null = null;
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'tools_get_status' || cmd === 'tools_check_updates') return current;
    if (cmd === 'tools_install') {
      await new Promise<void>((resolve) => {
        finishInstall = resolve;
      });
      current = afterInstall ?? current;
      return current;
    }
    if (cmd === 'tools_remove') {
      current = toolsStatus('missing', current.deno.source);
      return current;
    }
    return undefined;
  });
  return { finishInstall: () => finishInstall?.() };
}

const card = (id: 'yt_dlp' | 'deno') => within(screen.getByTestId(`tool-card-${id}`));
/** Renders the view and waits for the first status to arrive. */
async function renderView() {
  render(<ToolsSettingsView language="en" loc={loc} />);
  await screen.findByTestId('tool-card-yt_dlp');
}

describe('ToolsSettingsView', () => {
  beforeEach(() => listeners.clear());
  afterEach(cleanup);

  it('installs a missing yt-dlp with live download progress', async () => {
    const backend = mockBackend(toolsStatus('missing', 'managed'), toolsStatus('managed', 'managed'));
    await renderView();

    fireEvent.click(await card('yt_dlp').findByRole('button', { name: loc.tools.install }));
    expect(invokeMock).toHaveBeenCalledWith('tools_install', { tool: 'yt_dlp' });
    await waitFor(() => expect(listeners.has(TOOL_INSTALL_PROGRESS_EVENT)).toBe(true));

    act(() => listeners.get(TOOL_INSTALL_PROGRESS_EVENT)?.({ payload: { tool: 'yt_dlp', downloaded: 50, total: 200 } }));
    expect(card('yt_dlp').getByText('Downloading… 25%')).toBeTruthy();
    // The other tool waits for this install.
    expect((card('deno').getByRole('button', { name: loc.tools.remove }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => backend.finishInstall());
    await waitFor(() => expect(card('yt_dlp').getByText(loc.tools.sourceManaged)).toBeTruthy());
    expect(card('yt_dlp').getByRole('button', { name: loc.tools.remove })).toBeTruthy();
  });

  it('removes the managed copy', async () => {
    mockBackend(toolsStatus('managed', 'managed'));
    await renderView();

    fireEvent.click(await card('yt_dlp').findByRole('button', { name: loc.tools.remove }));

    expect(invokeMock).toHaveBeenCalledWith('tools_remove', { tool: 'yt_dlp' });
    await waitFor(() => expect(card('yt_dlp').getByText(loc.tools.sourceMissing)).toBeTruthy());
  });

  it('offers an update when the daily check finds one', async () => {
    mockBackend(
      toolsStatus('managed', 'managed', {
        yt_dlp: toolStatus('yt_dlp', 'managed', { update_available: true }),
      }),
    );
    await renderView();

    expect(await card('yt_dlp').findByText(loc.tools.updateAvailable)).toBeTruthy();
    expect(card('yt_dlp').getByRole('button', { name: loc.tools.update })).toBeTruthy();
  });

  it('explains a Deno that is too old and a missing JavaScript runtime', async () => {
    mockBackend(
      toolsStatus('system', 'system', {
        deno: toolStatus('deno', 'system', { version: '1.46.0', meets_min_version: false }),
        js_runtime: null,
      }),
    );
    await renderView();

    expect(await screen.findByText('This version is too old. Version 2.3 or newer is needed.')).toBeTruthy();
    expect(screen.getByText(loc.tools.jsRuntimeNone)).toBeTruthy();
  });

  it('explains a yt-dlp that is too old and offers the managed copy', async () => {
    mockBackend(
      toolsStatus('system', 'managed', {
        yt_dlp: toolStatus('yt_dlp', 'system', { version: '2024.04.09', meets_min_version: false }),
      }),
    );
    await renderView();

    expect(await screen.findByText('This version is too old. Version 2025.11.12 or newer is needed.')).toBeTruthy();
    expect(card('yt_dlp').getByRole('button', { name: loc.tools.install })).toBeTruthy();
  });

  it('saves the auto-update toggle and checks for updates on demand', async () => {
    mockBackend(toolsStatus('managed', 'managed'));
    await renderView();

    fireEvent.click(await screen.findByRole('switch', { name: loc.tools.autoUpdate }));
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'tools_auto_update', value: 'false' });

    fireEvent.click(screen.getByRole('button', { name: loc.tools.checkNow }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('tools_check_updates'));
  });

  it('follows a background auto-update', async () => {
    mockBackend(toolsStatus('managed', 'managed'));
    await renderView();
    await waitFor(() => expect(listeners.has(TOOLS_UPDATED_EVENT)).toBe(true));

    act(() =>
      listeners.get(TOOLS_UPDATED_EVENT)?.({
        payload: toolsStatus('managed', 'managed', {
          yt_dlp: toolStatus('yt_dlp', 'managed', { version: '2027.01.02' }),
        }),
      }),
    );

    expect(card('yt_dlp').getByText('Version 2027.01.02')).toBeTruthy();
  });
});
