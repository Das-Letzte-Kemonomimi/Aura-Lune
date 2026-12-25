// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { StemProject, StemProjectProgressPayload } from '../types/analysis';
import { fmt } from '../utils/fmt';
import { useStemProjects } from './useStemProjects';

const listeners = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, cb: (e: { payload: unknown }) => void) => {
    listeners.set(name, cb);
    return Promise.resolve(() => listeners.delete(name));
  }),
}));

const loc = getTranslations('en');
const project = (id: number, title: string) => ({ id, title, status: 'separating', progress: 0 }) as StemProject;
const emit = (payload: Partial<StemProjectProgressPayload>) =>
  act(async () => {
    listeners.get('auralune://stem-project-progress')?.({ payload });
  });

let stored: StemProject[];
beforeEach(() => {
  listeners.clear();
  stored = [project(1, 'One'), project(2, 'Two')];
  invokeMock.mockImplementation(async (command: string) => (command === 'list_stem_projects' ? stored : undefined));
});
afterEach(cleanup);

async function renderProjects() {
  const view = renderHook(() => useStemProjects(loc));
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}
const titles = (projects: StemProject[]) => projects.map((p) => p.title);

describe('useStemProjects', () => {
  it('loads and reports a failed read', async () => {
    const loaded = await renderProjects();
    expect(titles(loaded.result.current.projects)).toEqual(['One', 'Two']);
    expect(loaded.result.current.error).toBeNull();

    invokeMock.mockRejectedValue({ code: 'storage', message: 'Locked' });
    const failed = await renderProjects();
    expect(failed.result.current.error).toBe('Locked');
  });

  it('a ready event reloads', async () => {
    const view = await renderProjects();
    stored = [{ ...project(1, 'One'), status: 'ready' }, project(3, 'Three')];
    await emit({ project_id: 1, status: 'ready', progress: 1 });
    expect(titles(view.result.current.projects)).toEqual(['One', 'Three']);
  });

  it('progress updates only its own project', async () => {
    const view = await renderProjects();
    await emit({ project_id: 2, status: 'separating', progress: 0.5 });
    expect(view.result.current.projects.map((p) => p.progress)).toEqual([0, 0.5]);
  });

  it('a failed rename keeps the editor open', async () => {
    const view = await renderProjects();
    invokeMock.mockRejectedValueOnce({ code: 'validation', message: 'Taken' });
    let renamed = true;
    await act(async () => {
      renamed = await view.result.current.renameProject(1, 'New');
    });
    // The view closes its editor only on `true`.
    expect(renamed).toBe(false);
    expect(view.result.current.error).toBe(fmt(loc.stems.renameError, 'Taken'));
    expect(titles(view.result.current.projects)).toEqual(['One', 'Two']);

    await act(async () => {
      renamed = await view.result.current.renameProject(1, 'New');
    });
    expect(renamed).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('rename_stem_project', { projectId: 1, title: 'New' });
    expect(titles(view.result.current.projects)).toEqual(['New', 'Two']);
  });

  it('delete removes the row only after success', async () => {
    const view = await renderProjects();
    invokeMock.mockRejectedValueOnce({ code: 'io', message: 'Busy' });
    await act(async () => {
      await view.result.current.deleteProject(1);
    });
    expect(titles(view.result.current.projects)).toEqual(['One', 'Two']);
    expect(view.result.current.error).toBe(fmt(loc.stems.deleteError, 'Busy'));

    let deleted = () => {};
    invokeMock.mockImplementationOnce(() => new Promise<void>((resolve) => { deleted = resolve; }));
    let pending = Promise.resolve();
    act(() => {
      pending = view.result.current.deleteProject(1);
    });
    expect(titles(view.result.current.projects)).toEqual(['One', 'Two']);
    await act(async () => {
      deleted();
      await pending;
    });
    expect(invokeMock).toHaveBeenCalledWith('delete_stem_project', { projectId: 1 });
    expect(titles(view.result.current.projects)).toEqual(['Two']);
  });
});
