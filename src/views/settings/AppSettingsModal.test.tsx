import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppSettingsModal } from './AppSettingsModal';
import { getTranslations } from '../../i18n';

afterEach(cleanup);

describe('AppSettingsModal', () => {
  const loc = getTranslations('en');

  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    activeTab: 'general' as const,
    onSelectTab: vi.fn(),
    loc,
    generalProps: {
      loc,
      language: 'en' as const,
      onLanguageChange: vi.fn(),
      restoreSessionOnStartup: true,
      onToggleRestoreSessionOnStartup: vi.fn(),
      closeToTray: false,
      onToggleCloseToTray: vi.fn(),
      onClearListeningHistory: vi.fn(),
      desktopNotificationsEnabled: true,
      onToggleDesktopNotifications: vi.fn(),
      albumPlaybackMode: 'replace' as const,
      onSetAlbumPlaybackMode: vi.fn(),
      listeningHistoryEnabled: false,
      onToggleListeningHistory: vi.fn(),
      onOpenOnboarding: vi.fn(),
    },
    appearanceProps: {
      loc,
      buttonGlowEnabled: true,
      onToggleGlow: vi.fn(),
      uiScale: 1.0,
      onResetScale: vi.fn(),
      onSelectScale: vi.fn(),
      themes: [],
      currentTheme: { id: 'default', name: 'Default', tokens: {} } as any,
      onSelectTheme: vi.fn(),
      customBgPath: '',
      onCustomBgPathChange: vi.fn(),
      themeBgImage: '',
      onPickWallpaperFromDisk: vi.fn(),
      onWallpaperDrop: vi.fn(),
      onUploadBgImage: vi.fn(),
      onRemoveBgImage: vi.fn(),
      themeOverlay: 0.4,
      onThemeOverlayChange: vi.fn(),
      themeBlur: 10,
      onThemeBlurChange: vi.fn(),
      appIconStyle: 'classic' as const,
      onSelectIconStyle: vi.fn(),
      volumeOsdPosition: 'bottom-center' as const,
      onSetVolumeOsdPosition: vi.fn(),
    },
    playbackProps: {} as any,
    audioProps: {} as any,
    engineProps: {} as any,
    libraryProps: {
      loc,
      autoFetchCoversBg: true,
      onToggleAutoFetchCoversBg: vi.fn(),
      onTriggerBackgroundCoverFetch: vi.fn(),
      libraryFolders: [],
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
      libraryRefresh: { running: false, phase: '' as const, processed: 0, total: 0 },
      libraryRefreshSummary: null,
      dismissLibraryRefreshSummary: vi.fn(),
    },
    integrationsProps: {} as any,
    providersProps: { loc },
    dataProps: {
      loc,
      onExportBackup: vi.fn(),
      onImportBackup: vi.fn(),
      jsonExportContent: '',
      onExportTheme: vi.fn(),
      jsonImportContent: '',
      onJsonImportContentChange: vi.fn(),
      onImportTheme: vi.fn(),
    },
    toolsProps: { language: 'en' as const, loc },
    updatesProps: {} as any,
    aboutProps: {
      appIconStyle: 'classic' as const,
      appVersion: '1.2.3',
      buildInfo: null,
      language: 'en' as const,
      loc,
      onOpenHealthCheck: vi.fn(),
    },
  };

  it.each([
    ['general', () => loc.settings.language],
    ['appearance', () => loc.settings.themes],
    ['library', () => loc.settings.autoFetchCoversTitle],
    ['shortcuts', () => loc.shortcuts.editorHint],
    ['providers', () => loc.settings.nav.providers],
    ['data', () => loc.settings.backupTitle],
    ['about', () => loc.settings.disclaimerTitle],
  ] as const)('renders the %s tab content immediately', (tab, text) => {
    render(<AppSettingsModal {...defaultProps} activeTab={tab} />);
    expect(screen.getAllByText(text()).length).toBeGreaterThan(0);
  });

  it('lists every settings tab in the navigation and marks the active one', () => {
    render(<AppSettingsModal {...defaultProps} activeTab="library" />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(13);
    expect(screen.getByRole('tab', { name: loc.settings.nav.library }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('settings-tab-library');
  });

  it('selects a tab from the navigation', () => {
    const onSelectTab = vi.fn();
    render(<AppSettingsModal {...defaultProps} onSelectTab={onSelectTab} />);
    fireEvent.click(screen.getByRole('tab', { name: loc.settings.nav.integrations }));
    expect(onSelectTab).toHaveBeenCalledWith('integrations');
  });

  it('shows the Update pill on the Updates tab and in the rail footer only when an update is available', () => {
    const onSelectTab = vi.fn();
    const { rerender } = render(<AppSettingsModal {...defaultProps} onSelectTab={onSelectTab} />);
    expect(screen.getByText('v1.2.3')).toBeTruthy();
    expect(screen.queryByTestId('updates-tab-pill')).toBeNull();
    expect(screen.queryByTestId('settings-rail-update-btn')).toBeNull();
    rerender(<AppSettingsModal {...defaultProps} onSelectTab={onSelectTab} updateAvailable />);
    const pill = screen.getByTestId('updates-tab-pill');
    expect(pill).toBeTruthy();
    expect(pill.textContent).toBe(loc.updates.badge);
    fireEvent.click(screen.getByTestId('settings-rail-update-btn'));
    expect(onSelectTab).toHaveBeenCalledWith('updates');
  });

  it('renders and toggles the system playback notifications switch in General settings', () => {
    const onToggleDesktopNotifications = vi.fn();
    const { rerender } = render(
      <AppSettingsModal
        {...defaultProps}
        activeTab="general"
        generalProps={{
          ...defaultProps.generalProps,
          desktopNotificationsEnabled: false,
          onToggleDesktopNotifications,
        }}
      />,
    );

    const toggle = screen.getByRole('switch', {
      name: loc.settings.desktopNotificationsTitle,
    }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);

    fireEvent.click(toggle);
    expect(onToggleDesktopNotifications).toHaveBeenCalledTimes(1);

    rerender(
      <AppSettingsModal
        {...defaultProps}
        activeTab="general"
        generalProps={{
          ...defaultProps.generalProps,
          desktopNotificationsEnabled: true,
          onToggleDesktopNotifications,
        }}
      />,
    );
    expect(
      (
        screen.getByRole('switch', {
          name: loc.settings.desktopNotificationsTitle,
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
  });

  it('filters settings tabs by keyword and jumps to the first match on Enter', () => {
    const onSelectTab = vi.fn();
    render(<AppSettingsModal {...defaultProps} onSelectTab={onSelectTab} />);

    const search = screen.getByRole('textbox', { name: loc.facetsFilter.search });
    fireEvent.change(search, { target: { value: 'pipewire' } });

    const navList = screen.getByRole('tablist', { name: loc.settings.title });
    const tabs = within(navList).getAllByRole('tab');
    expect(tabs).toHaveLength(1);
    expect(tabs[0].textContent).toContain(loc.settings.nav.audio);

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSelectTab).toHaveBeenCalledWith('audio');

    fireEvent.change(search, { target: { value: 'nonexistent-setting-xyz' } });
    expect(screen.queryByRole('tablist', { name: loc.settings.title })).toBeNull();
    expect(screen.getByText(loc.commandPalette.noResults)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: loc.library.clearSearch }));
    expect(within(screen.getByRole('tablist', { name: loc.settings.title })).getAllByRole('tab')).toHaveLength(13);
  });
});
