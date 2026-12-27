import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSettingsSnapshot } from '../../api/settings';
import { TestAppContexts, type AppContextValues } from '../../test/appContexts';
import { invokeMock } from '../../test/ipcMock';
import type { LibraryRefreshProgress } from '../../types/library';
import { OnboardingHost } from './OnboardingHost';

// The unit is for display only; its canvases and artwork have tests of their own.
vi.mock('./sections/SetupUnit', () => ({ SetupUnit: () => null, SetupLamps: () => null }));

const IDLE: LibraryRefreshProgress = { running: false, phase: '', processed: 0, total: 0 };

const actions = {
  completeOnboarding: vi.fn(),
  setActiveTab: vi.fn(),
  changeLanguage: vi.fn(),
  handleSelectTheme: vi.fn(),
  handleAddLibraryFolder: vi.fn(),
  reloadLibraryFolders: vi.fn(),
  cancelLibraryJob: vi.fn(),
  dismissLibraryRefreshSummary: vi.fn(),
  refreshOutputs: vi.fn(),
};

function setup({ completed = true, library }: { completed?: boolean; library?: AppContextValues['library'] } = {}) {
  return render(
    <TestAppContexts
      preferences={{
        changeLanguage: actions.changeLanguage,
        handleSelectTheme: actions.handleSelectTheme,
        themes: [],
        nowPlayingVisualMode: 'cover',
        listeningHistoryEnabled: true,
      }}
      shell={{ setActiveTab: actions.setActiveTab }}
      modals={{ onboardingCompleted: completed, completeOnboarding: actions.completeOnboarding }}
      dsp={{ outputs: null, refreshOutputs: actions.refreshOutputs }}
      library={{
        librarySummary: { total_tracks: 0, total_albums: 0, total_duration_ms: 0, youtube_songs_without_album: 0 },
        libraryFolders: [],
        libraryFoldersBusy: false,
        libraryFoldersError: null,
        libraryFolderCoveredBy: null,
        libraryRefresh: IDLE,
        handleAddLibraryFolder: actions.handleAddLibraryFolder,
        reloadLibraryFolders: actions.reloadLibraryFolders,
        cancelLibraryJob: actions.cancelLibraryJob,
        dismissLibraryRefreshSummary: actions.dismissLibraryRefreshSummary,
        ...library,
      }}
    >
      <OnboardingHost />
    </TestAppContexts>,
  );
}

const next = () => fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
const dialog = (name: string) => screen.getByRole('dialog', { name });

describe('OnboardingHost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSettingsSnapshot();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('walks through the steps, focuses each title and ends in the library', () => {
    setup();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Welcome to Auralune' }));
    next();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Where is your music?' }));
    expect(screen.getByText('Step 2 of 4')).toBeTruthy();
    next();
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));
    expect(actions.completeOnboarding).toHaveBeenCalledTimes(1);
    expect(actions.dismissLibraryRefreshSummary).toHaveBeenCalledTimes(1);
    expect(actions.setActiveTab).toHaveBeenCalledWith('library');
  });

  it('goes back on Escape and never ends the setup with it', () => {
    setup();
    next();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(dialog('Welcome to Auralune')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(dialog('Welcome to Auralune')).toBeTruthy();
    expect(actions.completeOnboarding).not.toHaveBeenCalled();
  });

  it('can be skipped without opening another page', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Skip setup' }));
    expect(actions.completeOnboarding).toHaveBeenCalledTimes(1);
    expect(actions.setActiveTab).not.toHaveBeenCalled();
  });

  it('adds a folder and reports a folder that could not be added', () => {
    setup({ library: { libraryFoldersError: 'No access' } });
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Add folder' }));
    expect(actions.handleAddLibraryFolder).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toContain('No access');
  });

  it('shows the running scan, lets it be cancelled and does not hold up the next step', () => {
    setup({ library: { libraryRefresh: { running: true, phase: 'reading-tags', processed: 50, total: 200 } } });
    next();
    expect(screen.getByRole('progressbar', { name: 'Reading tags' }).getAttribute('aria-valuenow')).toBe('25');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(actions.cancelLibraryJob).toHaveBeenCalledTimes(1);
    next();
    expect(dialog('Choose your look')).toBeTruthy();
  });

  it('starts in the system language only on a first run without a saved one', async () => {
    vi.stubGlobal('navigator', { ...navigator, languages: ['pl-PL', 'en-US'] });
    invokeMock.mockResolvedValue({});
    setup({ completed: false });
    await waitFor(() => expect(actions.changeLanguage).toHaveBeenCalledWith('pl'));
    cleanup();

    actions.changeLanguage.mockClear();
    resetSettingsSnapshot();
    invokeMock.mockResolvedValue({ app_language: 'de' });
    setup({ completed: false });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(actions.changeLanguage).not.toHaveBeenCalled();
    cleanup();

    setup();
    await Promise.resolve();
    expect(actions.changeLanguage).not.toHaveBeenCalled();
  });
});
