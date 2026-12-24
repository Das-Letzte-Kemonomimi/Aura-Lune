import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { Theme } from '../types/theme';
import { fmt } from '../utils/fmt';
import { useThemeFiles } from './useThemeFiles';

const loc = getTranslations('en');
const theme = { id: 'mine', name: 'Night / Day' } as Theme;
const options = {
  loc,
  showMessage: vi.fn(),
  loadThemes: vi.fn(() => Promise.resolve()),
  flushPendingSave: vi.fn(() => Promise.resolve()),
  cancelPendingSave: vi.fn(),
};
const setup = () => renderHook(() => useThemeFiles(options)).result.current;

beforeEach(() => vi.clearAllMocks());

describe('useThemeFiles', () => {
  it('exports with a usable file name, after waiting slider changes are saved', async () => {
    invokeMock.mockResolvedValueOnce('/tmp/a.auralune-theme').mockResolvedValueOnce('/tmp/a.auralune-theme');
    const files = setup();
    await act(() => files.handleExportTheme(theme));

    expect(invokeMock).toHaveBeenNthCalledWith(1, 'pick_save_destination', {
      defaultName: 'Night - Day.auralune-theme',
      extension: 'auralune-theme',
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'export_theme', {
      themeId: 'mine',
      destination: '/tmp/a.auralune-theme',
    });
    expect(options.flushPendingSave.mock.invocationCallOrder[0]).toBeLessThan(invokeMock.mock.invocationCallOrder[1]);

    const [text, , action] = options.showMessage.mock.calls[0];
    expect(text).toBe(fmt(loc.themeFiles.exported, '/tmp/a.auralune-theme'));
    await act(async () => action.onClick());
    expect(invokeMock).toHaveBeenLastCalledWith('open_containing_folder', { filePath: '/tmp/a.auralune-theme' });
  });

  it('shows an imported theme and says when its wallpaper is missing', async () => {
    invokeMock.mockResolvedValueOnce('/tmp/a.auralune-theme').mockResolvedValueOnce({ theme, wallpaper_missing: true });
    const files = setup();
    await act(() => files.handleImportTheme());

    expect(invokeMock).toHaveBeenNthCalledWith(2, 'import_theme', { path: '/tmp/a.auralune-theme' });
    expect(options.loadThemes).toHaveBeenCalledOnce();
    expect(options.showMessage).toHaveBeenCalledWith(
      `${fmt(loc.notifications.themeImported, theme.name)} ${loc.themeFiles.wallpaperMissing}`,
      true,
    );
  });

  it('drops waiting slider changes of a theme that is deleted', async () => {
    const files = setup();
    await act(() => files.handleDeleteTheme(theme));
    expect(options.cancelPendingSave).toHaveBeenCalledOnce();
    expect(invokeMock).toHaveBeenCalledWith('delete_theme', { themeId: 'mine' });
    expect(options.loadThemes).toHaveBeenCalledOnce();
  });
});
