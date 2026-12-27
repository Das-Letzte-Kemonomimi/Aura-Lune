import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { LibraryHeader, type LibraryHeaderProps } from './LibraryHeader';

function buildProps(overrides: Partial<LibraryHeaderProps> = {}): LibraryHeaderProps {
  return {
    loc: getTranslations('en'),
    librarySummary: { total_tracks: 0, total_albums: 0, total_duration_ms: 0, youtube_songs_without_album: 0 },
    albums: [],
    albumsWithoutCoverCount: 0,
    coverSyncProgress: { running: false, processed: 0, total: 0 },
    handleShuffleAll: vi.fn(),
    setShowDownloadHub: vi.fn(),
    onOpenDownloads: vi.fn(),
    handlePickFolder: vi.fn(async () => {}),
    handlePickFiles: vi.fn(async () => {}),
    setIsScanFolderOpen: vi.fn(),
    isScanFolderOpen: false,
    libraryRefresh: { running: false, phase: '', processed: 0, total: 0 },
    startLibraryRefresh: vi.fn(async () => {}),
    updateDownloadCovers: vi.fn(async () => {}),
    handleTriggerBackgroundCoverFetch: vi.fn(async () => {}),
    setIsDuplicateFinderOpen: vi.fn(),
    setIsFileRenamerOpen: vi.fn(),
    setIsCueModalOpen: vi.fn(),
    ...overrides,
  };
}

describe('LibraryHeader', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders Sync Missing Covers button with count badge when covers are missing', () => {
    const handleTriggerBackgroundCoverFetch = vi.fn(async () => {});
    render(
      <LibraryHeader
        {...buildProps({
          albumsWithoutCoverCount: 7,
          handleTriggerBackgroundCoverFetch,
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /More actions/i }));
    const item = screen.getByRole('menuitem', { name: /Sync Missing Covers/i });
    expect(item).toBeTruthy();
    expect(item.textContent).toContain('7');

    fireEvent.click(item);
    expect(handleTriggerBackgroundCoverFetch).toHaveBeenCalledTimes(1);
  });

  it('omits the count badge when all albums have covers and still dispatches on click', () => {
    const handleTriggerBackgroundCoverFetch = vi.fn(async () => {});
    render(
      <LibraryHeader
        {...buildProps({
          albumsWithoutCoverCount: 0,
          handleTriggerBackgroundCoverFetch,
        })}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'More actions' });
    fireEvent.click(trigger);
    const item = screen.getByRole('menuitem', { name: 'Sync Missing Covers' });
    expect(item.textContent?.trim()).toBe('Sync Missing Covers');

    fireEvent.click(item);
    expect(handleTriggerBackgroundCoverFetch).toHaveBeenCalledTimes(1);
  });

  it('shows processed/total progress and disables the item while sync is running', () => {
    const handleTriggerBackgroundCoverFetch = vi.fn(async () => {});
    render(
      <LibraryHeader
        {...buildProps({
          albumsWithoutCoverCount: 12,
          coverSyncProgress: { running: true, processed: 4, total: 12 },
          handleTriggerBackgroundCoverFetch,
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /More actions/i }));
    const item = screen.getByRole('menuitem', { name: /Syncing Covers/i }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(item.textContent).toContain('4/12');

    fireEvent.click(item);
    expect(handleTriggerBackgroundCoverFetch).not.toHaveBeenCalled();
  });

  it('starts a library refresh from the menu', () => {
    const startLibraryRefresh = vi.fn(async () => {});
    render(<LibraryHeader {...buildProps({ startLibraryRefresh })} />);

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Refresh library' }));
    expect(startLibraryRefresh).toHaveBeenCalledTimes(1);
  });

  it('updates the covers of YouTube songs only after a confirmation', () => {
    const updateDownloadCovers = vi.fn(async () => {});
    const librarySummary = { total_tracks: 9, total_albums: 1, total_duration_ms: 0, youtube_songs_without_album: 4 };
    render(<LibraryHeader {...buildProps({ updateDownloadCovers, librarySummary })} />);

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Update YouTube Covers' }));
    expect(updateDownloadCovers).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog').textContent).toContain('Songs to check: 4');

    fireEvent.click(screen.getByRole('button', { name: 'Update covers' }));
    expect(updateDownloadCovers).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: /Update YouTube covers/ })).toBeNull();
  });

  it('offers no cover update without songs from YouTube', () => {
    render(<LibraryHeader {...buildProps()} />);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Update YouTube Covers' })).toBeNull();
  });

  it('acts on the filtered list', () => {
    const listActions = { play: vi.fn(), addToQueue: vi.fn(), saveAsPlaylist: vi.fn() };
    render(<LibraryHeader {...buildProps({ listActions })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play list' }));
    expect(listActions.play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add this list to the queue' }));
    expect(listActions.addToQueue).toHaveBeenCalledTimes(1);
  });

  it('disables Refresh library and shows the percentage while running', () => {
    const startLibraryRefresh = vi.fn(async () => {});
    render(
      <LibraryHeader
        {...buildProps({
          startLibraryRefresh,
          libraryRefresh: { running: true, phase: 'reading-tags', processed: 30, total: 120 },
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const button = screen.getByRole('menuitem', { name: /Refresh library/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('25%');
  });
});
