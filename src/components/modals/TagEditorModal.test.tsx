import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
});
