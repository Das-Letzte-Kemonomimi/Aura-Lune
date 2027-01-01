import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { mockDownloadsManager } from '../../test/downloadsManager';
import { NewDownloadForm } from '../downloads/sections/NewDownloadForm';
import { DownloadDefaultsGroup } from './DownloadDefaultsGroup';

afterEach(cleanup);

const loc = getTranslations('en');

/** The download form and the settings rows on the same stored choices, as in the app. */
function Both({ enqueueError = null }: { enqueueError?: string | null }) {
  const [defaultFormat, setDefaultFormat] = useState('original');
  const [defaultBitrate, setDefaultBitrate] = useState('0');
  const downloads = mockDownloadsManager({
    defaultFormat,
    setDefaultFormat,
    defaultBitrate,
    setDefaultBitrate,
    enqueueError,
  });
  return (
    <>
      <div data-testid="settings">
        <DownloadDefaultsGroup loc={loc} downloads={downloads} />
      </div>
      <div data-testid="form">
        <NewDownloadForm loc={loc} downloads={{ ...downloads, enqueueError: null }} />
      </div>
    </>
  );
}

describe('DownloadDefaultsGroup', () => {
  it('shows the quality only for formats that offer one, and resets it when the format changes', () => {
    render(<Both />);
    const settings = within(screen.getByTestId('settings'));
    const form = within(screen.getByTestId('form'));
    const quality = () => settings.queryByRole('combobox', { name: loc.urlImport.encodingQuality });
    expect(quality()).toBeNull();

    fireEvent.click(settings.getByRole('combobox', { name: loc.urlImport.targetFormat }));
    fireEvent.click(screen.getByRole('option', { name: 'MP3' }));
    expect(quality()?.textContent).toContain('320 kbps');
    expect(form.getByRole('button', { name: /320 kbps/ }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(form.getByRole('button', { name: /^OPUS/ }));
    expect(quality()?.textContent).toContain('160 kbps');
  });

  it('says in both places what a format other than Original costs', () => {
    render(<Both />);
    const settings = within(screen.getByTestId('settings'));
    const form = within(screen.getByTestId('form'));
    expect(form.getByText(loc.urlImport.originalNotice)).toBeTruthy();

    fireEvent.click(form.getByRole('button', { name: /^FLAC/ }));

    expect(form.getByText(/FLAC cannot add quality/)).toBeTruthy();
    expect(settings.getByText(/FLAC cannot add quality/)).toBeTruthy();
  });

  it('shows an error of the folder picker, but not one left by the download form', () => {
    render(<Both enqueueError="No space left" />);
    const settings = within(screen.getByTestId('settings'));
    expect(settings.queryByRole('alert')).toBeNull();

    fireEvent.click(settings.getByRole('button', { name: loc.urlImport.browse }));
    expect(settings.getByRole('alert').textContent).toContain('No space left');
  });
});
