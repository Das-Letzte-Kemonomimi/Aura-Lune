import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { TagEditorModal } from './TagEditorModal';

const track = {
  id: 1,
  path: '/music/a.flac',
  format: 'flac',
  bit_depth: 16,
  sample_rate: 44100,
  channels: 2,
  file_size: 1000,
};
const loc = getTranslations('en');

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('TagEditorModal', () => {
  afterEach(cleanup);

  it('cannot be saved until the tags of the file were read', async () => {
    invokeMock.mockRejectedValueOnce(new Error('drive is asleep'));
    render(<TagEditorModal track={track} currentLang="en" onClose={vi.fn()} onSaveSuccess={vi.fn()} />);

    expect((await screen.findByRole('alert')).textContent).toContain('drive is asleep');
    expect(button(loc.tagEditor.saveToFile).disabled).toBe(true);
    expect(button(loc.tagEditor.identifyAcoustId).disabled).toBe(true);

    invokeMock.mockResolvedValue({ title: 'Song', artist: 'Artist', genre: 'Jazz' });
    fireEvent.click(button(loc.stats.retry));

    expect(await screen.findByDisplayValue('Jazz')).toBeTruthy();
    expect(button(loc.tagEditor.saveToFile).disabled).toBe(false);
  });

  it('marks the required tag that is empty, and saves and closes once it is filled in', async () => {
    invokeMock.mockResolvedValue({ title: 'Song', artist: 'Artist' });
    const onClose = vi.fn();
    render(<TagEditorModal track={track} currentLang="en" onClose={onClose} onSaveSuccess={vi.fn()} />);
    const artist = await screen.findByLabelText(loc.tagEditor.artist);

    fireEvent.change(artist, { target: { value: ' ' } });
    fireEvent.click(button(loc.tagEditor.saveToFile));
    expect(artist.getAttribute('aria-invalid')).toBe('true');
    expect(invokeMock).not.toHaveBeenCalledWith('update_track_metadata', expect.anything());

    fireEvent.change(artist, { target: { value: 'Aiko' } });
    fireEvent.click(button(loc.tagEditor.saveToFile));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('refuses a number out of range instead of writing it, and goes to its field', async () => {
    invokeMock.mockResolvedValue({ title: 'Song', artist: 'Artist', track_no: 3 });
    render(<TagEditorModal track={track} currentLang="en" onClose={vi.fn()} onSaveSuccess={vi.fn()} />);
    const trackNumber = await screen.findByLabelText(loc.tagEditor.trackNumber);

    fireEvent.change(trackNumber, { target: { value: '0' } });
    fireEvent.click(button(loc.tagEditor.saveToFile));
    expect(screen.getByRole('alert').textContent).toBe(loc.tagEditor.invalidNumber);
    expect(document.activeElement).toBe(trackNumber);
    expect(invokeMock).not.toHaveBeenCalledWith('update_track_metadata', expect.anything());
  });
});
