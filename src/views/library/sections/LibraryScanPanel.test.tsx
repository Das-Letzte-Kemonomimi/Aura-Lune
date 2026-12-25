import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import type { ScanSummaryDto } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { LibraryScanPanel } from './LibraryScanPanel';

afterEach(cleanup);

const loc = getTranslations('en');

function renderResult(changes: Partial<ScanSummaryDto>) {
  const scanResult: ScanSummaryDto = {
    total_files_found: 9,
    new_or_updated_tracks: 0,
    skipped_unchanged: 7,
    relinked: 0,
    removed: 0,
    errors: 0,
    ...changes,
  };
  render(
    <LibraryScanPanel
      loc={loc}
      setIsScanFolderOpen={vi.fn()}
      scanFolder="/music"
      setScanFolder={vi.fn()}
      handlePickFolder={vi.fn()}
      handleScanLibrary={vi.fn()}
      isScanning={false}
      scanResult={scanResult}
    />,
  );
}

it('says how many moved songs a scan found again and how many it removed', () => {
  renderResult({ relinked: 2, removed: 3 });
  expect(screen.getByText(fmt(loc.library.refreshSummary.relinked, '2'))).toBeTruthy();
  expect(screen.getByText(fmt(loc.library.refreshSummary.missing_removed, '3'))).toBeTruthy();
});

it('leaves moved and removed songs out when there are none', () => {
  renderResult({});
  expect(screen.getByText(fmt(loc.library.scanSummary, '9', '0', '7'))).toBeTruthy();
  expect(screen.queryByText(fmt(loc.library.refreshSummary.relinked, '0'))).toBeNull();
  expect(screen.queryByText(fmt(loc.library.refreshSummary.missing_removed, '0'))).toBeNull();
});
