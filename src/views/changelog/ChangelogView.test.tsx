import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import type { ReleaseEntry, ReleaseNotes } from './changelogModel';

const { loadReleaseNotes } = vi.hoisted(() => ({
  loadReleaseNotes: vi.fn<(entry: ReleaseEntry) => Promise<ReleaseNotes>>(),
}));

vi.mock('./changelogData', () => {
  const counts = { added: 0, changed: 0, fixed: 1 };
  return {
    loadReleaseNotes,
    releaseEntries: [
      { version: '2.0.1-dev', counts, unreleased: true },
      ...['2.0.0', '1.1.0', '1.0.0', '0.9.0'].map((version) => ({
        version,
        date: '2026-11-20',
        author: 'Test Author',
        counts,
      })),
    ] satisfies ReleaseEntry[],
  };
});

import { ChangelogView } from './ChangelogView';

const loc = getTranslations('en').changelog;
const row = (name: RegExp) => screen.getByRole('button', { name });

describe('ChangelogView', () => {
  beforeEach(() => {
    loadReleaseNotes.mockReset();
    loadReleaseNotes.mockImplementation(async ({ version }) => ({
      fixed: [{ en: `Fix in ${version}`, pl: `Poprawka w ${version}` }],
    }));
  });
  afterEach(cleanup);

  it('opens the newest release and loads no other text', async () => {
    render(<ChangelogView currentLang="en" channel="stable" />);
    expect(await screen.findByText('Fix in 2.0.0')).toBeTruthy();
    expect(row(/v2\.0\.0/).getAttribute('aria-expanded')).toBe('true');
    expect(row(/v1\.1\.0/).getAttribute('aria-expanded')).toBe('false');
    expect(loadReleaseNotes).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/-dev/)).toBeNull();
  });

  it('puts unreleased notes first on dev builds', async () => {
    render(<ChangelogView currentLang="en" channel="dev" />);
    expect(await screen.findByText('Fix in 2.0.1-dev')).toBeTruthy();
    expect(screen.getByText(loc.devBadge)).toBeTruthy();
    expect(row(/v2\.0\.0/).textContent).toContain(loc.latestBadge);
  });

  it('lists the previous major version and folds away older ones', () => {
    render(<ChangelogView currentLang="en" channel="stable" />);
    expect(row(/v1\.0\.0/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /v0\.9\.0/ })).toBeNull();
    fireEvent.click(row(/^Version 0/));
    expect(row(/v0\.9\.0/)).toBeTruthy();
  });

  it('opens several releases at once and shows Polish text in Polish', async () => {
    render(<ChangelogView currentLang="pl" channel="stable" />);
    fireEvent.click(row(/v1\.1\.0/));
    expect(await screen.findByText('Poprawka w 1.1.0')).toBeTruthy();
    expect(screen.getByText('Poprawka w 2.0.0')).toBeTruthy();
  });

  it('says when notes fail to load and tries again on reopening', async () => {
    loadReleaseNotes.mockRejectedValueOnce(new Error('gone'));
    render(<ChangelogView currentLang="en" channel="stable" />);
    expect((await screen.findByRole('alert')).textContent).toBe(loc.loadError);

    fireEvent.click(row(/v2\.0\.0/));
    fireEvent.click(row(/v2\.0\.0/));
    expect(await screen.findByText('Fix in 2.0.0')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
