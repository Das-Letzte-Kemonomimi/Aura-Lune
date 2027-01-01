import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';
import { CreateStemProjectModal } from './CreateStemProjectModal';

afterEach(cleanup);

const loc = getTranslations('en');

function renderDialog(listEngines: () => Promise<unknown>) {
  const onProjectCreated = vi.fn();
  invokeMock.mockImplementation((command: string) =>
    command === 'list_model_packs' ? listEngines() : Promise.resolve({ id: 7 }),
  );
  render(
    <CreateStemProjectModal
      onClose={() => {}}
      track={{ id: 3, title: 'Song', artist: 'Artist' }}
      onProjectCreated={onProjectCreated}
      currentLang="en"
    />,
  );
  return onProjectCreated;
}

describe('CreateStemProjectModal', () => {
  it('names the engine and the tracks it will create', async () => {
    renderDialog(() =>
      Promise.resolve([{ id: 'pack_dsp_cascade', name: 'Built-in engine', unlocked_stems: ['kick', 'bass'] }]),
    );
    expect(await screen.findByText('Built-in engine')).toBeTruthy();
    expect(screen.getByText(fmt(loc.stems.outputTracks, '2'))).toBeTruthy();
    expect(screen.getByText('kick')).toBeTruthy();
  });

  it('asks for the full separation even when the engine list did not load', async () => {
    const onProjectCreated = renderDialog(() => Promise.reject(new Error('offline')));
    expect((await screen.findByRole('alert')).textContent).toContain('offline');
    fireEvent.click(screen.getByRole('button', { name: loc.stems.createAndMix }));
    await waitFor(() => expect(onProjectCreated).toHaveBeenCalledWith(7));
    expect(invokeMock).toHaveBeenCalledWith(
      'create_stem_project',
      expect.objectContaining({ trackId: 3, requestedPacks: ['pack_dsp_cascade'] }),
    );
  });
});
