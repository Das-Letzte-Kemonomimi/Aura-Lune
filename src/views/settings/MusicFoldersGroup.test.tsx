import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MusicFoldersGroup, type MusicFoldersGroupProps } from './MusicFoldersGroup';
import { getTranslations } from '../../i18n';

const loc = getTranslations('en');

function renderGroup(overrides: Partial<MusicFoldersGroupProps> = {}) {
  const props: MusicFoldersGroupProps = {
    loc,
    libraryFolders: [
      { path: '/home/me/Music', track_count: 12, available: true },
      { path: '/mnt/usb', track_count: 4, available: false },
    ],
    libraryFoldersBusy: false,
    libraryFoldersError: null,
    libraryFolderCoveredBy: null,
    onReloadLibraryFolders: vi.fn(),
    onAddLibraryFolder: vi.fn(),
    onRemoveLibraryFolder: vi.fn(),
    onCheckLibraryFolders: vi.fn(),
    onFullScan: vi.fn(),
    checkLibraryOnStartup: true,
    onToggleCheckLibraryOnStartup: vi.fn(),
    watchLibraryFolders: true,
    onToggleWatchLibraryFolders: vi.fn(),
    libraryRefresh: { running: false, phase: '', processed: 0, total: 0 },
    libraryRefreshSummary: null,
    dismissLibraryRefreshSummary: vi.fn(),
    ...overrides,
  };
  render(<MusicFoldersGroup {...props} />);
  return props;
}

describe('MusicFoldersGroup', () => {
  afterEach(cleanup);

  it('lists the folders and marks a disconnected one', () => {
    const props = renderGroup();
    expect(screen.getByText('/home/me/Music')).toBeTruthy();
    expect(screen.getByText('Not connected')).toBeTruthy();
    expect(props.onReloadLibraryFolders).toHaveBeenCalled();
  });

  it('removes a folder only after confirmation', () => {
    const props = renderGroup();
    fireEvent.click(screen.getByRole('button', { name: 'Remove folder /mnt/usb' }));
    expect(props.onRemoveLibraryFolder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: loc.settings.libraryFolders.remove }));
    expect(props.onRemoveLibraryFolder).toHaveBeenCalledWith('/mnt/usb');
  });

  it('adds, checks and scans through the buttons', () => {
    const props = renderGroup();
    fireEvent.click(screen.getByRole('button', { name: 'Add folder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check for new changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rescan all music files' }));
    expect(props.onAddLibraryFolder).toHaveBeenCalledTimes(1);
    expect(props.onCheckLibraryFolders).toHaveBeenCalledTimes(1);
    expect(props.onFullScan).toHaveBeenCalledTimes(1);
  });

  it('switches folder watching off', () => {
    const props = renderGroup();
    fireEvent.click(screen.getByRole('switch', { name: loc.settings.libraryFolders.watch }));
    expect(props.onToggleWatchLibraryFolders).toHaveBeenCalledWith(false);
  });

  it('shows progress and locks the actions while a scan runs', () => {
    renderGroup({ libraryRefresh: { running: true, phase: 'reading-tags', processed: 5, total: 10 } });
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add folder' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Rescan all music files' })).toHaveProperty('disabled', true);
  });
});
