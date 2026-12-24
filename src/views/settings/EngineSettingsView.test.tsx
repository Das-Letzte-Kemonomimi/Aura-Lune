// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EngineSettingsView, type EngineSettingsViewProps } from './EngineSettingsView';
import { getTranslations } from '../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');

it('lets R3 be the start-up engine', () => {
  const onSetDefaultDspEngine = vi.fn();
  const props = {
    loc,
    eqAutoStartup: false,
    onToggleEqAutoStartup: vi.fn(),
    dspAutoStartup: false,
    onToggleDspAutoStartup: vi.fn(),
    dspDefaultEngine: 'RubberBand',
    onSetDefaultDspEngine,
    audioBufferMs: 600,
    onSetAudioBuffer: vi.fn(),
    dspBlockSize: 2048,
    onSetDspBlockSize: vi.fn(),
    crossfeedEnabled: false,
    crossfeedPreset: 'Default',
    crossfeedFcut: 700,
    crossfeedFeed: 45,
    onSetCrossfeed: vi.fn(),
  } as EngineSettingsViewProps;
  render(<EngineSettingsView {...props} />);

  const select = screen.getByRole('combobox', { name: new RegExp(loc.settings.dspStartupTitle) });
  expect(select.textContent).toContain('Rubber Band R2');
  fireEvent.click(select);
  fireEvent.click(screen.getByRole('option', { name: 'Rubber Band R3' }));

  expect(onSetDefaultDspEngine).toHaveBeenCalledWith('RubberBandR3');
});
