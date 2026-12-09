import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AutoEqOnlinePane } from './AutoEqOnlinePane';
import { getTranslations } from '../../../i18n';
import { matchEngineToTarget } from '../../../utils/graphicEqMatch';
import { invokeMock } from '../../../test/ipcMock';
import type { AutoEqCatalogEntry, AutoEqCatalogPage, AutoEqCatalogStatus, AutoEqRemoteProfile } from '../../../types/autoeq';

const loc = getTranslations('en');

const STATUS: AutoEqCatalogStatus = {
  cached: true,
  entry_count: 3,
  fetched_at_secs: 1_790_000_000,
  stale: false,
  sources: ['crinacle', 'oratory1990'],
};
const EMPTY_STATUS: AutoEqCatalogStatus = { cached: false, entry_count: 0, fetched_at_secs: null, stale: false, sources: [] };

const HD600: AutoEqCatalogEntry = { name: 'Sennheiser HD 600', source: 'oratory1990', rig: '', form: 'over-ear' };
const HD600_CRINACLE: AutoEqCatalogEntry = { name: 'Sennheiser HD 600', source: 'crinacle', rig: 'GRAS 43AG-7', form: 'over-ear' };
const ARIA: AutoEqCatalogEntry = { name: 'Moondrop Aria', source: 'crinacle', rig: '711', form: 'in-ear' };

const PROFILE: AutoEqRemoteProfile = { preamp_db: -7.5, bands: [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1, 3.9, -6.5] };

interface Backend {
  status?: AutoEqCatalogStatus;
  refreshed?: AutoEqCatalogStatus;
  refreshError?: unknown;
  pages?: (offset: number) => AutoEqCatalogPage;
  profileError?: unknown;
}

function backend({ status = STATUS, refreshed = STATUS, refreshError, pages, profileError }: Backend = {}) {
  const items = [HD600, HD600_CRINACLE, ARIA];
  invokeMock.mockImplementation(async (cmd: string, args?: { offset?: number }) => {
    switch (cmd) {
      case 'autoeq_catalog_status':
        return status;
      case 'autoeq_refresh_catalog':
        if (refreshError) throw refreshError;
        return refreshed;
      case 'autoeq_search_catalog':
        return pages ? pages(args?.offset ?? 0) : { total: items.length, items };
      case 'autoeq_fetch_profile':
        if (profileError) throw profileError;
        return PROFILE;
      default:
        return undefined;
    }
  });
}

function setup(matchEngine = false) {
  const props = {
    loc,
    language: 'en',
    applyPreamp: true,
    onApplyPreampChange: vi.fn(),
    matchEngine,
    onMatchEngineChange: vi.fn(),
    appliedId: null,
    onApply: vi.fn(),
    onResetFlat: vi.fn(),
  };
  render(<AutoEqOnlinePane {...props} />);
  return props;
}

const calls = (cmd: string) => invokeMock.mock.calls.filter(([name]) => name === cmd);

beforeEach(() => {
  invokeMock.mockReset();
});
afterEach(cleanup);

describe('AutoEqOnlinePane before the catalog is downloaded', () => {
  it('explains the download, and fetches nothing until the user asks', async () => {
    backend({ status: EMPTY_STATUS });
    setup();
    await screen.findByRole('button', { name: new RegExp(loc.autoEq.onlineLoad) });
    expect(screen.getByText(loc.autoEq.onlineIntro)).toBeTruthy();
    expect(calls('autoeq_refresh_catalog')).toHaveLength(0);
    expect(calls('autoeq_search_catalog')).toHaveLength(0);
    expect(calls('autoeq_fetch_profile')).toHaveLength(0);
  });

  it('downloads on click and then lists the catalog', async () => {
    backend({ status: EMPTY_STATUS, refreshed: STATUS });
    setup();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(loc.autoEq.onlineLoad) }));
    await screen.findByRole('button', { name: /^Moondrop Aria/ });
    expect(calls('autoeq_refresh_catalog')).toHaveLength(1);
  });

  it('shows the failure and keeps the button when the download fails', async () => {
    backend({ status: EMPTY_STATUS, refreshError: { code: 'network', message: 'connection refused' } });
    setup();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(loc.autoEq.onlineLoad) }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(loc.autoEq.onlineOffline);
    expect(alert.textContent).toContain('connection refused');
    expect(screen.getByRole('button', { name: new RegExp(loc.autoEq.onlineLoad) })).toBeTruthy();
  });
});

describe('AutoEqOnlinePane with a downloaded catalog', () => {
  it('lists every source of a model and loads the selected profile once', async () => {
    backend();
    setup();
    const rows = await screen.findAllByRole('button', { name: /^Sennheiser HD 600/ });
    expect(rows).toHaveLength(2);

    await screen.findByRole('heading', { name: 'Sennheiser HD 600' });
    expect(calls('autoeq_fetch_profile')).toEqual([
      ['autoeq_fetch_profile', { source: 'oratory1990', rig: '', form: 'over-ear', name: 'Sennheiser HD 600' }],
    ]);
    expect(screen.getByText('Measured by oratory1990')).toBeTruthy();
  });

  it('fetches the profile of another source with its rig', async () => {
    backend();
    setup();
    fireEvent.click((await screen.findAllByRole('button', { name: /^Sennheiser HD 600/ }))[1]);
    await waitFor(() => expect(calls('autoeq_fetch_profile')).toHaveLength(2));
    expect(calls('autoeq_fetch_profile')[1][1]).toEqual({
      source: 'crinacle',
      rig: 'GRAS 43AG-7',
      form: 'over-ear',
      name: 'Sennheiser HD 600',
    });
    await screen.findByText('Measured by crinacle on GRAS 43AG-7');
  });

  it('applies the downloaded profile', async () => {
    backend();
    const props = setup();
    await screen.findByRole('heading', { name: 'Sennheiser HD 600' });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${loc.autoEq.applyBtn} Sennheiser HD 600`) }));
    expect(props.onApply).toHaveBeenCalledTimes(1);
    expect(props.onApply.mock.calls[0][0]).toMatchObject({
      id: 'online|oratory1990||over-ear|Sennheiser HD 600',
      origin: 'online',
      bands: PROFILE.bands,
      preampDb: -7.5,
    });
    expect(props.onApply.mock.calls[0][1]).toEqual({ bands: PROFILE.bands, preampDb: -7.5 });
  });

  it('applies gains fitted to the equalizer when matching is on', async () => {
    backend();
    const props = setup(true);
    await screen.findByRole('heading', { name: 'Sennheiser HD 600' });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${loc.autoEq.applyBtn} Sennheiser HD 600`) }));
    const fitted = matchEngineToTarget(PROFILE.bands, -7.5);
    expect(props.onApply.mock.calls[0][1]).toEqual({ bands: fitted.bands, preampDb: fitted.preampDb });
    expect(fitted.bands).not.toEqual(PROFILE.bands);
  });

  it('searches the catalog (debounced) with the text, type and source filters', async () => {
    backend();
    setup();
    await screen.findByRole('button', { name: /^Moondrop Aria/ });
    expect(calls('autoeq_search_catalog')[0][1]).toEqual({
      query: '',
      form: null,
      source: null,
      offset: 0,
      limit: 60,
    });

    fireEvent.change(screen.getByRole('textbox', { name: loc.autoEq.searchPlaceholder }), { target: { value: 'aria' } });
    fireEvent.click(screen.getByRole('tab', { name: loc.autoEq.formInEar }));
    await waitFor(() =>
      expect(calls('autoeq_search_catalog').at(-1)?.[1]).toEqual({
        query: 'aria',
        form: 'in-ear',
        source: null,
        offset: 0,
        limit: 60,
      }),
    );
  });

  it('pages: "Show more" appends the next page', async () => {
    const all = Array.from({ length: 100 }, (_, i) => ({ ...ARIA, name: `Model ${String(i).padStart(3, '0')}` }));
    backend({ pages: (offset) => ({ total: 100, items: all.slice(offset, offset + 60) }) });
    setup();
    await screen.findByRole('button', { name: /^Model 000/ });
    expect(screen.queryByRole('button', { name: /^Model 099/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.autoEq.onlineLoadMore) }));
    await waitFor(() => expect(calls('autoeq_search_catalog').at(-1)?.[1].offset).toBe(60));
    await waitFor(() => expect(screen.queryByRole('button', { name: new RegExp(loc.autoEq.onlineLoadMore) })).toBeNull());
  });

  it('shows a clear message when one profile cannot be loaded', async () => {
    backend({ profileError: { code: 'network', message: 'HTTP 404' } });
    setup();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(loc.autoEq.onlineProfileError);
    expect(alert.textContent).toContain('HTTP 404');
  });

  it('hints that a week-old copy should be refreshed, and refreshes on request', async () => {
    backend({ status: { ...STATUS, stale: true } });
    setup();
    await screen.findByText(loc.autoEq.onlineStale);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.autoEq.onlineRefresh) }));
    await waitFor(() => expect(calls('autoeq_refresh_catalog')).toHaveLength(1));
  });
});
