import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { StemProjectsLibraryView } from './StemProjectsLibraryView';

const t = getTranslations('en').stems;
const project = { id: 4, title: 'Long', artist: 'Artist', album: 'Album', status: 'ready', progress: 1, channels: [], disk_size_bytes: 0 };

beforeEach(() => {
  invokeMock.mockImplementation(async (command: string) => (command === 'list_stem_projects' ? [project] : null));
});
afterEach(cleanup);

async function renderProject() {
  const onOpenProject = vi.fn();
  render(<StemProjectsLibraryView currentLang="en" onOpenProject={onOpenProject} />);
  return { onOpenProject, card: await screen.findByRole('button', { name: `${t.openStudio}: Long` }) };
}

describe('StemProjectsLibraryView', () => {
  it('opens a project from its whole card', async () => {
    const { onOpenProject, card } = await renderProject();
    fireEvent.click(card);
    expect(onOpenProject).toHaveBeenCalledWith(4);
  });

  it('asks next to the button before it deletes a project', async () => {
    const { onOpenProject } = await renderProject();
    fireEvent.click(screen.getByRole('button', { name: t.deleteProject }));
    const question = screen.getByRole('dialog', { name: t.deleteProject });
    expect(invokeMock).not.toHaveBeenCalledWith('delete_stem_project', expect.anything());

    fireEvent.click(within(question).getByRole('button', { name: t.deleteProject }));
    await waitFor(() => expect(screen.queryByText('Long')).toBeNull());
    expect(invokeMock).toHaveBeenCalledWith('delete_stem_project', { projectId: 4 });
    expect(onOpenProject).not.toHaveBeenCalled();
  });
});
