import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AutoEqModal } from './AutoEqModal';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import * as database from '../../utils/autoEqDatabase';
import type { AutoEqBands, AutoEqProfile } from '../../utils/autoEqDatabase';
import { matchEngineToTarget } from '../../utils/graphicEqMatch';

vi.mock('../../utils/autoEqDatabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/autoEqDatabase')>()),
  loadAutoEqBundle: vi.fn(),
}));

const loc = getTranslations('en');

function makeProfile(name: string, source: string, form: AutoEqProfile['form'], bands: AutoEqBands, preampDb: number): AutoEqProfile {
  return { id: `${form}|${name}`, name, source, rig: '', form, bands, preampDb, origin: 'bundled' };
}

const HD600 = makeProfile('Sennheiser HD 600', 'oratory1990', 'over-ear', [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1, 3.9, -6.5], -7.5);
const HD650 = makeProfile('Sennheiser HD 650', 'crinacle', 'over-ear', [2, 1, 0, 0, 0, 0, 0, 0, 0, 0], -2);
const ARIA = makeProfile('Moondrop Aria', 'crinacle', 'in-ear', [0.8, 0.4, -0.2, -0.6, 0.2, 0.9, -0.4, -1.5, 1.2, -0.3], -1.2);

function setup(overrides: Partial<React.ComponentProps<typeof AutoEqModal>> = {}) {
  const props = {
    isOpen: true,
    onClose: vi.fn(),
    onApplyProfile: vi.fn(),
    onResetFlat: vi.fn(),
    currentLang: 'en' as const,
    ...overrides,
  };
  render(<AutoEqModal {...props} />);
  return props;
}

const nameButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

beforeEach(() => {
  localStorage.clear();
  vi.mocked(database.loadAutoEqBundle).mockResolvedValue({ upstreamCommit: 'a'.repeat(40), profiles: [HD600, HD650, ARIA] });
});

afterEach(cleanup);

describe('AutoEqModal', () => {
  it('shows a loading state, then the catalog with the first profile selected', async () => {
    setup();
    expect(screen.getByRole('status').textContent).toContain(loc.autoEq.loading);
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    expect(nameButton('Sennheiser HD 600').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Sennheiser HD 600' })).toBeTruthy();
    expect(screen.getByText('Measured by oratory1990')).toBeTruthy();
    expect(screen.getByTestId('graphic-eq-curve')).toBeTruthy();
  });

  it('shows an error when the catalog cannot be loaded', async () => {
    vi.mocked(database.loadAutoEqBundle).mockRejectedValue(new Error('chunk failed'));
    setup();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(loc.autoEq.loadError);
    expect(alert.textContent).toContain('chunk failed');
  });

  it('narrows the list with the search box and shows an empty state without matches', async () => {
    setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    const search = screen.getByRole('textbox', { name: loc.autoEq.searchPlaceholder });

    fireEvent.change(search, { target: { value: 'moondrop' } });
    expect(screen.queryByRole('button', { name: /^Sennheiser HD 600/ })).toBeNull();
    expect(nameButton('Moondrop Aria').getAttribute('aria-pressed')).toBe('true');

    fireEvent.change(search, { target: { value: 'no such headphone' } });
    expect(screen.getAllByText(loc.autoEq.noModels).length).toBeGreaterThan(0);
  });

  it('filters by headphone type', async () => {
    setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    fireEvent.click(screen.getByRole('tab', { name: loc.autoEq.formInEar }));
    expect(screen.queryByRole('button', { name: /^Sennheiser HD 600/ })).toBeNull();
    expect(nameButton('Moondrop Aria')).toBeTruthy();
  });

  it('selects another profile to preview', async () => {
    setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    fireEvent.click(nameButton('Sennheiser HD 650'));
    expect(screen.getByRole('heading', { name: 'Sennheiser HD 650' })).toBeTruthy();
  });

  it('applies the selected profile fitted to the equalizer by default, and marks it as active', async () => {
    const { onApplyProfile } = setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${loc.autoEq.applyBtn} Sennheiser HD 600`) }));

    const fitted = matchEngineToTarget(HD600.bands, -7.5);
    expect(onApplyProfile).toHaveBeenCalledWith(fitted.bands, fitted.preampDb, 'Sennheiser HD 600');
    await waitFor(() => expect(within(nameButton('Sennheiser HD 600')).getByText(loc.autoEq.active)).toBeTruthy());
  });

  it('applies the profile exactly as published when matching is switched off, and remembers the choice', async () => {
    const { onApplyProfile } = setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    fireEvent.click(screen.getByRole('switch', { name: loc.autoEq.matchEngine }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.autoEq.applyBtn) }));
    expect(onApplyProfile).toHaveBeenCalledWith([...HD600.bands], -7.5, 'Sennheiser HD 600');
    expect(localStorage.getItem('auralune_autoeq_match_engine')).toBe('false');
  });

  it('applies 0 dB preamp when preamp compensation is switched off', async () => {
    const { onApplyProfile } = setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    fireEvent.click(screen.getByRole('switch', { name: loc.autoEq.preampCompensation }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.autoEq.applyBtn) }));
    expect(onApplyProfile).toHaveBeenCalledWith(matchEngineToTarget(HD600.bands, -7.5).bands, 0, 'Sennheiser HD 600');
  });

  it('draws the target as a dashed line next to the equalizer curve', async () => {
    setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    expect(screen.getByTestId('graphic-eq-target-line')).toBeTruthy();
    expect(screen.getByText(loc.autoEq.curveLegend)).toBeTruthy();
  });

  it('resets the equalizer to flat', async () => {
    const { onResetFlat } = setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.autoEq.resetFlat) }));
    expect(onResetFlat).toHaveBeenCalledTimes(1);
  });

  it('makes no catalog request while the built-in list is shown', async () => {
    setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('switches to the online catalog, which waits for an explicit download', async () => {
    invokeMock.mockResolvedValue({ cached: false, entry_count: 0, fetched_at_secs: null, stale: false, sources: [] });
    setup();
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });

    fireEvent.click(screen.getByRole('tab', { name: loc.autoEq.scopeOnline }));
    await screen.findByRole('button', { name: new RegExp(loc.autoEq.onlineLoad) });
    expect(invokeMock.mock.calls.map(([cmd]) => cmd)).toEqual(['autoeq_catalog_status']);

    fireEvent.click(screen.getByRole('tab', { name: loc.autoEq.scopeBuiltIn }));
    await screen.findByRole('button', { name: /^Sennheiser HD 600/ });
  });
});
