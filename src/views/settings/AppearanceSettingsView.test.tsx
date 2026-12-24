import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { BACKGROUND_VISUALS_KEY } from '../../hooks/useBackgroundVisuals';
import { HIDDEN_NAV_TABS_KEY } from '../../hooks/useNavTabs';
import { PAGE_WIDTH_KEY } from '../../hooks/useThemeManager';
import { FONT_SIZE_KEY, UI_FONT_KEY } from '../../utils/typography';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';
import { AppearanceSettingsView, type AppearanceSettingsViewProps } from './AppearanceSettingsView';

const loc = getTranslations('en');

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const props: AppearanceSettingsViewProps = {
  loc,
  buttonGlowEnabled: true,
  onToggleGlow: vi.fn(),
  uiScale: 1,
  onResetScale: vi.fn(),
  onSelectScale: vi.fn(),
  themes: [],
  onSelectTheme: vi.fn(),
  onImportTheme: vi.fn(),
  onExportTheme: vi.fn(),
  onDeleteTheme: vi.fn(),
  onRestoreTheme: vi.fn(),
  customBgPath: '',
  onCustomBgPathChange: vi.fn(),
  themeBgImage: null,
  onPickWallpaperFromDisk: vi.fn(),
  onWallpaperDrop: vi.fn(),
  onUploadBgImage: vi.fn(),
  onRemoveBgImage: vi.fn(),
  themeOverlay: 0.4,
  onThemeOverlayChange: vi.fn(),
  themeBlur: 8,
  onThemeBlurChange: vi.fn(),
  appIconStyle: 'classic',
  onSelectIconStyle: vi.fn(),
  volumeOsdPosition: 'bottom-center',
  onSetVolumeOsdPosition: vi.fn(),
};

describe('AppearanceSettingsView navigation entries', () => {
  it('switches views off from the dropdown and counts what is left', () => {
    render(<AppearanceSettingsView {...props} />);
    const trigger = screen.getByRole('button', { name: fmt(loc.settings.navTabsSummary, 8, 8) });
    fireEvent.click(trigger);

    const menu = within(screen.getByRole('dialog', { name: loc.settings.navTabsTitle }));
    fireEvent.click(menu.getByRole('checkbox', { name: loc.nav.radio }));
    fireEvent.click(menu.getByRole('checkbox', { name: loc.nav.search }));

    expect(localStorage.getItem(HIDDEN_NAV_TABS_KEY)).toBe('radio,search');
    expect(trigger.textContent).toBe(fmt(loc.settings.navTabsSummary, 6, 8));
  });
});

describe('AppearanceSettingsView volume HUD', () => {
  it('picks the position from a dropdown', () => {
    const onSetVolumeOsdPosition = vi.fn();
    render(<AppearanceSettingsView {...props} onSetVolumeOsdPosition={onSetVolumeOsdPosition} />);

    fireEvent.click(screen.getByRole('combobox', { name: loc.settings.volumeOsdPosTitle }));
    fireEvent.click(screen.getByRole('option', { name: loc.settings.volumeOsdTopRight }));

    expect(onSetVolumeOsdPosition).toHaveBeenCalledWith('top-right');
  });
});

describe('AppearanceSettingsView page width', () => {
  it('starts centred and stores the picked width', () => {
    render(<AppearanceSettingsView {...props} />);
    const group = within(screen.getByRole('region', { name: loc.settings.pageWidthTitle }));
    const centred = group.getByRole('button', { name: loc.settings.pageWidthCentered });
    const wide = group.getByRole('button', { name: loc.settings.pageWidthWide });
    expect(centred.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(wide);
    expect(wide.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem(PAGE_WIDTH_KEY)).toBe('wide');
  });
});

describe('AppearanceSettingsView background visuals', () => {
  it('starts slowed down and stores the choice', () => {
    render(<AppearanceSettingsView {...props} />);
    const group = within(screen.getByRole('tablist', { name: loc.settings.backgroundVisualsTitle }));
    const freeze = group.getByRole('tab', { name: loc.settings.backgroundVisualsFreeze });
    expect(group.getByRole('tab', { name: loc.settings.backgroundVisualsSlow }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(freeze);
    expect(freeze.getAttribute('aria-selected')).toBe('true');
    expect(localStorage.getItem(BACKGROUND_VISUALS_KEY)).toBe('freeze');
  });
});

describe('AppearanceSettingsView font size', () => {
  it('steps up to the limit and returns to the default', () => {
    render(<AppearanceSettingsView {...props} />);
    const increase = screen.getByRole<HTMLButtonElement>('button', { name: loc.settings.fontSizeIncrease });
    const reset = screen.getByRole<HTMLButtonElement>('button', { name: loc.settings.fontSizeReset });
    expect(reset.disabled).toBe(true);

    for (let step = 0; step < 6; step += 1) fireEvent.click(increase);
    expect(localStorage.getItem(FONT_SIZE_KEY)).toBe('20');
    expect(increase.disabled).toBe(true);

    fireEvent.click(reset);
    expect(screen.getByText('16 px')).toBeTruthy();
  });
});

describe('AppearanceSettingsView font', () => {
  it('lists the installed fonts after the default and stores the pick', async () => {
    invokeMock.mockResolvedValue(['DejaVu Sans', 'Noto Sans']);
    render(<AppearanceSettingsView {...props} />);
    await act(async () => {});
    expect(invokeMock.mock.calls.map((call) => call[0])).toContain('list_system_fonts');

    fireEvent.click(screen.getByRole('combobox', { name: loc.settings.fontTitle }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      loc.settings.fontDefault,
      'DejaVu Sans',
      'Noto Sans',
    ]);
    fireEvent.click(screen.getByRole('option', { name: 'Noto Sans' }));
    expect(localStorage.getItem(UI_FONT_KEY)).toBe('Noto Sans');
  });

  it('keeps the default and the saved font when fonts cannot be listed', async () => {
    localStorage.setItem(UI_FONT_KEY, 'Gone Font');
    invokeMock.mockRejectedValue(new Error('no fc-list'));
    render(<AppearanceSettingsView {...props} />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('combobox', { name: loc.settings.fontTitle }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([loc.settings.fontDefault, 'Gone Font']);
  });
});

describe('AppearanceSettingsView background', () => {
  it('renders image preview and calls remove when an image wallpaper is active', () => {
    const onRemoveBgImage = vi.fn();
    const { container } = render(
      <AppearanceSettingsView
        {...props}
        themeBgImage="auralune-media://localhost/bg/deadbeef.png"
        onRemoveBgImage={onRemoveBgImage}
      />,
    );

    const previewDiv = container.querySelector('[style*="deadbeef.png"]');
    expect(previewDiv).not.toBeNull();
    expect(container.querySelector('video')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: loc.common.remove }));
    expect(onRemoveBgImage).toHaveBeenCalledTimes(1);
  });

  it('keeps the video preview quiet: metadata only, no second playing copy of the wallpaper', () => {
    const { container } = render(
      <AppearanceSettingsView
        {...props}
        themeBgImage="auralune-media://localhost/bg/loop.mp4"
      />,
    );

    const video = container.querySelector('video');
    expect(video?.getAttribute('src')).toBe('auralune-media://localhost/bg/loop.mp4');
    expect(video?.getAttribute('preload')).toBe('metadata');
    expect(video?.hasAttribute('autoplay')).toBe(false);
    expect(video?.muted).toBe(true);
  });
});
