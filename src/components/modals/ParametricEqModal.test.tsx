import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';
import type { ParametricEqPresetDto, ParametricEqStateDto } from '../../utils/parametricEqMath';
import { ParametricEqModal } from './ParametricEqModal';

const loc = getTranslations('en');
const t = loc.parametricEq;
const withGain = (gain_db: number): ParametricEqStateDto => ({
  enabled: true,
  preamp_db: 0,
  bands: [{ id: 'b1', filter_type: 'peak', freq: 1000, gain_db, q: 1.41, enabled: true }],
});
const preset: ParametricEqPresetDto = { id: 'test-warm', name: 'Warm', description: '', state: withGain(-2) };

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'get_parametric_eq_state') return withGain(0);
    if (command === 'get_parametric_eq_presets') return [preset];
    return command === 'parse_equalizer_apo_config' ? withGain(3.47) : undefined;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const presetSelect = () => screen.getByRole('combobox', { name: t.presetLabel });
const openImport = () => fireEvent.click(screen.getByRole('button', { name: t.importExportBtn }));
const importField = () =>
  within(screen.getByRole('dialog', { name: t.importExportTitle })).getByRole<HTMLTextAreaElement>('textbox');
const CLIPPING = /3\.5/;

async function renderWithPreset() {
  render(<ParametricEqModal onClose={() => {}} currentLang="en" />);
  await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_parametric_eq_presets'));
  fireEvent.click(presetSelect());
  fireEvent.click(await screen.findByRole('option', { name: /Warm/ }));
  expect(presetSelect().textContent).toContain('Warm');
}

describe('ParametricEqModal', () => {
  it('no longer names the preset once its preamp was changed by hand', async () => {
    await renderWithPreset();
    fireEvent.change(screen.getByRole('slider', { name: t.preamp }), { target: { value: '-3' } });
    expect(presetSelect().textContent).toContain(t.customProfile);
  });

  it('lets the exported text be deleted, to make room for a pasted one', async () => {
    await renderWithPreset();
    openImport();
    expect(importField().value).toContain('Filter 1: ON PK Fc 1000.0 Hz Gain -2.0 dB Q 1.41');
    fireEvent.change(importField(), { target: { value: '' } });
    expect(importField().value).toBe('');
  });

  it('ends the clipping warning for an imported gain with two decimals', async () => {
    await renderWithPreset();
    openImport();
    fireEvent.click(screen.getByRole('button', { name: t.applyPasted }));
    fireEvent.click(await screen.findByRole('button', { name: CLIPPING }));
    expect(screen.queryByRole('button', { name: CLIPPING })).toBeNull();
  });

  it('goes back to the editor with the first Escape and closes with the second', async () => {
    const onClose = vi.fn();
    render(<ParametricEqModal onClose={onClose} currentLang="en" />);
    openImport();
    expect(document.activeElement).toBe(importField());

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t.importExportBtn }));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('stays on the pasted text and says why it was refused', async () => {
    await renderWithPreset();
    openImport();
    invokeMock.mockResolvedValueOnce({ ...withGain(0), bands: [] });
    fireEvent.click(screen.getByRole('button', { name: t.applyPasted }));
    expect((await screen.findByRole('alert')).textContent).toBe(t.noBandsError);
    expect(importField().getAttribute('aria-invalid')).toBe('true');
  });

  it('selects a band by its row', async () => {
    await renderWithPreset();
    fireEvent.click(screen.getByRole('button', { name: t.addBand }));
    const row = (number: number) => screen.getByRole('button', { name: fmt(t.selectBand, number) });
    expect(row(2).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(row(1));
    expect(row(1).getAttribute('aria-pressed')).toBe('true');
  });

  it('lets go of a band when the system takes the touch over', async () => {
    await renderWithPreset();
    const band = document.querySelector('svg g.cursor-pointer')!;
    fireEvent.pointerDown(band);
    fireEvent.pointerCancel(band);
    fireEvent.pointerMove(band, { clientX: 40, clientY: 40 });
    expect(presetSelect().textContent).toContain('Warm');
  });
});
