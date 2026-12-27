import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { TagEditorModal } from './TagEditorModal';

const loc = getTranslations('en');

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('TagEditorModal', () => {
  afterEach(cleanup);

  it('cannot be saved until the tags of the file were read', async () => {
    invokeMock.mockRejectedValueOnce(new Error('drive is asleep'));
    render(
      <TagEditorModal trackId={1} filePath="/music/a.flac" currentLang="en" onClose={vi.fn()} onSaveSuccess={vi.fn()} />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('drive is asleep');
    expect(button(loc.tagEditor.saveToFile).disabled).toBe(true);
    expect(button(loc.tagEditor.identifyAcoustId).disabled).toBe(true);

    invokeMock.mockResolvedValue({ title: 'Song', artist: 'Artist', genre: 'Jazz' });
    fireEvent.click(button(loc.stats.retry));

    expect(await screen.findByDisplayValue('Jazz')).toBeTruthy();
    expect(button(loc.tagEditor.saveToFile).disabled).toBe(false);
  });
});
