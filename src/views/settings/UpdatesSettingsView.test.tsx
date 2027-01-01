import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';

vi.mock('../changelog/changelogData', () => {
  const counts = { added: 1, changed: 0, fixed: 0 };
  return {
    loadReleaseNotes: async () => ({ added: [{ en: 'A feature', pl: 'Funkcja' }] }),
    releaseEntries: [
      { version: '2.0.0-dev', counts, unreleased: true },
      { version: '1.1.5', date: '2026-11-20', author: 'Test Author', counts },
    ],
  };
});

import { UpdatesSettingsView } from './UpdatesSettingsView';
import { getTranslations } from '../../i18n';
import type { UpdateManager } from '../../hooks/useUpdateManager';
import { fmt } from '../../utils/fmt';
import type { BuildInfo, UpdateInfo } from '../../types/updates';

const loc = getTranslations('en');

const build: BuildInfo = {
  version: '1.1.6',
  commit: 'a'.repeat(40),
  commit_short: 'aaaaaaa',
  channel: 'stable',
  install_kind: 'app_image_managed',
};

const info: UpdateInfo = {
  available: true,
  channel: 'stable',
  current_version: '1.1.6',
  current_commit: build.commit,
  latest_version: '1.2.0',
  latest_commit: null,
  release_url: 'https://github.com/x/y/releases/tag/v1.2.0',
  release_notes: null,
  asset: null,
  install_kind: 'app_image_managed',
  can_install: true,
  checked_at: 1700000000,
};

function manager(overrides: Partial<UpdateManager> = {}): UpdateManager {
  return {
    buildInfo: build,
    info,
    checking: false,
    installing: false,
    installed: false,
    previousVersion: null,
    progress: null,
    error: null,
    isSkipped: false,
    hasUpdate: true,
    autoCheckEnabled: true,
    checkNow: vi.fn(),
    install: vi.fn(),
    findPrevious: vi.fn(async () => '1.1.5'),
    installPrevious: vi.fn(),
    restart: vi.fn(),
    skip: vi.fn(),
    setAutoCheck: vi.fn(),
    ...overrides,
  };
}

const page = (updates: UpdateManager) => <UpdatesSettingsView language="en" loc={loc} updates={updates} />;

describe('UpdatesSettingsView', () => {
  afterEach(cleanup);

  it('offers install for a managed AppImage', () => {
    const p = manager();
    render(page(p));
    fireEvent.click(screen.getByText(loc.updates.install));
    expect(p.install).toHaveBeenCalled();
    expect(screen.queryByText(loc.updates.noticeSystem)).toBeNull();
  });

  it('leaves updates to Flatpak: a notice, and nothing to check or switch on', () => {
    render(page(manager({ buildInfo: { ...build, install_kind: 'flatpak' }, info: null })));
    expect(screen.getByText(loc.updates.noticeFlatpak)).toBeTruthy();
    expect(screen.queryByRole('button', { name: loc.updates.checkNow })).toBeNull();
    expect(screen.queryByRole('switch', { name: loc.updates.autoCheck })).toBeNull();
  });

  it('shows a notice instead of the install button for system installs', () => {
    render(
      page(manager({
          buildInfo: { ...build, install_kind: 'system' },
          info: { ...info, install_kind: 'system', can_install: false },
        })),
    );
    expect(screen.getByText(loc.updates.noticeSystem)).toBeTruthy();
    expect(screen.queryByText(loc.updates.install)).toBeNull();
  });

  it('offers install for Windows NSIS and writable Windows portable builds', () => {
    const pNsis = manager({
      buildInfo: { ...build, install_kind: 'windows_nsis' },
      info: { ...info, install_kind: 'windows_nsis', can_install: true },
    });
    const { rerender } = render(page(pNsis));
    expect(screen.getByText(loc.updates.kindWindowsNsis)).toBeTruthy();
    expect(screen.getByText(loc.updates.install)).toBeTruthy();
    expect(screen.queryByText(loc.updates.noticeWindowsPortable)).toBeNull();

    const pPortable = manager({
      buildInfo: { ...build, install_kind: 'windows_portable' },
      info: { ...info, install_kind: 'windows_portable', can_install: true },
    });
    rerender(page(pPortable));
    expect(screen.getByText(loc.updates.kindWindowsPortable)).toBeTruthy();
    expect(screen.getByText(loc.updates.install)).toBeTruthy();
    expect(screen.queryByText(loc.updates.noticeWindowsPortable)).toBeNull();
  });

  it('shows a manual update notice for read-only portable or missing portable archive', () => {
    const { rerender } = render(
      page(manager({
          buildInfo: { ...build, install_kind: 'windows_portable_read_only' },
          info: { ...info, install_kind: 'windows_portable_read_only', can_install: false },
        })),
    );
    expect(screen.getByText(loc.updates.kindWindowsPortableReadOnly)).toBeTruthy();
    expect(screen.getByText(loc.updates.noticeWindowsPortable)).toBeTruthy();
    expect(screen.queryByText(loc.updates.install)).toBeNull();

    rerender(
      page(manager({
          buildInfo: { ...build, install_kind: 'windows_portable' },
          info: { ...info, install_kind: 'windows_portable', can_install: false },
        })),
    );
    expect(screen.getByText(loc.updates.noticeWindowsPortable)).toBeTruthy();
    expect(screen.queryByText(loc.updates.install)).toBeNull();
  });

  it('shows restart after installation and the up-to-date message otherwise', () => {
    const p = manager({ installed: true });
    const { rerender } = render(page(p));
    fireEvent.click(screen.getByText(loc.updates.restartNow));
    expect(p.restart).toHaveBeenCalled();

    rerender(page(manager({ info: { ...info, available: false } })));
    expect(screen.getByText(loc.updates.upToDate)).toBeTruthy();
  });

  it('reports download progress and errors', () => {
    render(
      page(manager({ installing: true, progress: { downloaded: 50, total: 200 }, error: 'boom' })),
    );
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
    expect(screen.getByRole('alert').textContent).toContain('boom');
  });
});

describe('UpdatesSettingsView previous version', () => {
  afterEach(cleanup);

  const upToDate = { ...info, available: false, latest_version: '1.1.6' };
  const goBack = () => screen.queryByRole('button', { name: loc.updates.previousButton });

  it('names the older version and installs it only after a yes', async () => {
    const p = manager({ info: upToDate });
    render(page(p));
    fireEvent.click(goBack()!);
    expect(await screen.findByText(fmt(loc.updates.previousConfirmTitle, '1.1.5'))).toBeTruthy();
    // A second press of Enter lands on the safe answer.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: loc.common.cancel }));
    expect(p.installPrevious).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: loc.updates.install }));
    expect(p.installPrevious).toHaveBeenCalledWith('1.1.5');
    expect(goBack()).toBeTruthy();
  });

  it('installs nothing when the question is cancelled', async () => {
    const p = manager({ info: upToDate });
    render(page(p));
    fireEvent.click(goBack()!);
    fireEvent.click(await screen.findByRole('button', { name: loc.common.cancel }));
    expect(document.activeElement).toBe(goBack());
    expect(p.installPrevious).not.toHaveBeenCalled();
  });

  it('says when there is no older version', async () => {
    render(page(manager({ findPrevious: async () => null })));
    fireEvent.click(goBack()!);
    expect(await screen.findByText(loc.updates.previousNone)).toBeTruthy();
    expect(goBack()).toBeTruthy();
  });

  it.each(['system', 'app_image_other', 'windows_portable_read_only', 'dev_server', 'flatpak'] as const)(
    'is not offered for %s, which cannot replace itself',
    (install_kind) => {
      render(page(manager({ buildInfo: { ...build, install_kind } })));
      expect(goBack()).toBeNull();
    },
  );

  it('shows its own progress, not that of the offered update', () => {
    render(
      page(manager({ installing: true, previousVersion: '1.1.5', progress: { downloaded: 50, total: 200 } })),
    );
    expect(screen.getByRole('progressbar', { name: fmt(loc.updates.previousDownloading, '1.1.5', 25) })).toBeTruthy();
    expect(screen.getByRole('button', { name: loc.updates.install }).getAttribute('aria-busy')).toBeNull();
  });

  it('offers the restart into the older version once it is there', () => {
    const p = manager({ info: upToDate, installed: true, previousVersion: '1.1.5' });
    render(page(p));
    expect(screen.getByText(fmt(loc.updates.previousReady, '1.1.5'))).toBeTruthy();
    expect(screen.queryByText(loc.updates.installedReady)).toBeNull();
    expect(goBack()).toBeNull();
    fireEvent.click(screen.getByText(loc.updates.restartNow));
    expect(p.restart).toHaveBeenCalled();
  });
});

describe('UpdatesSettingsView release notes', () => {
  afterEach(cleanup);

  it('renders markdown release notes instead of raw syntax and shows the update pill', () => {
    render(
      page(manager({ info: { ...info, release_notes: '## Highlights\n- **Faster** startup\n- `code` bit' } })),
    );
    // The card is collapsed by default: the notes appear once it is expanded.
    expect(screen.queryByText('Faster')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: loc.updates.releaseNotes }));
    expect(screen.getByRole('heading', { name: 'Highlights' })).toBeTruthy();
    expect(screen.getByText('Faster').tagName).toBe('STRONG');
    expect(screen.getByText('code').tagName).toBe('CODE');
    expect(screen.queryByText(/## Highlights/)).toBeNull();
    expect(screen.getByText(loc.updates.available)).toBeTruthy();
  });
});

describe('UpdatesSettingsView layout', () => {
  afterEach(cleanup);

  it('keeps the automatic check switch next to "Check now" and lists the changelog below', async () => {
    const p = manager();
    render(page(p));
    fireEvent.click(screen.getByRole('switch', { name: loc.updates.autoCheck }));
    expect(p.setAutoCheck).toHaveBeenCalledWith(false);
    expect(await screen.findByRole('heading', { name: loc.changelog.title })).toBeTruthy();
    expect(screen.queryByText(loc.changelog.devBadge)).toBeNull();
  });

  it('shows dev changelog entries when running on the dev channel', async () => {
    render(page(manager({ buildInfo: { ...build, channel: 'dev' } })));
    expect(await screen.findByText(loc.changelog.devBadge)).toBeTruthy();
  });
});
