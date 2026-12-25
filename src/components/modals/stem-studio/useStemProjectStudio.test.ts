// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import type { StemChannel, StemProject } from '../../../types/analysis';
import { useStemProjectStudio } from './useStemProjectStudio';

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

const loc = getTranslations('en');
const vocals = { id: 'vocals', volume: 0.75, pan: 0, mute: false, solo: false } as StemChannel;
const project = (id: number) => ({ id, title: `Project ${id}`, status: 'ready', channels: [vocals] }) as StemProject;

beforeEach(() => {
  invokeMock.mockImplementation(async (command: string, args?: { projectId: number }) => {
    if (command === 'get_stem_project') return project(args!.projectId);
    return command === 'get_stem_project_mixes' ? [] : undefined;
  });
});
afterEach(cleanup);

const opened = { projectId: 1, isOpen: true, isPlaying: false, currentTimeMs: 0 };
/** Lets the queued fetch, its answers and the effects that follow them run. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const calls = (name: string) => invokeMock.mock.calls.filter(([command]) => command === name);

async function renderStudio() {
  const view = renderHook((props: typeof opened) => useStemProjectStudio({ ...props, loc }), { initialProps: opened });
  await settle();
  return view;
}

describe('useStemProjectStudio', () => {
  it('loads the stems once per opened project', async () => {
    const view = await renderStudio();
    expect(calls('load_stem_project')).toHaveLength(1);

    view.rerender({ ...opened, isPlaying: true, currentTimeMs: 5000 });
    await settle();
    expect(calls('load_stem_project')).toHaveLength(1);

    view.rerender({ ...opened, isOpen: false });
    view.rerender(opened);
    await settle();
    expect(calls('load_stem_project')).toHaveLength(2);
  });

  it('a slow answer for another project is ignored', async () => {
    let answerFirst: (answer: StemProject) => void = () => {};
    invokeMock.mockImplementationOnce(() => new Promise<StemProject>((resolve) => { answerFirst = resolve; }));
    const view = await renderStudio();

    view.rerender({ ...opened, projectId: 2 });
    await settle();
    await act(async () => {
      answerFirst(project(1));
    });

    expect(view.result.current.project?.id).toBe(2);
    expect(calls('load_stem_project').map(([, args]) => args.projectId)).toEqual([2]);
  });

  it('a mix saved with master volume 0 loads as 0', async () => {
    const view = await renderStudio();
    act(() => {
      view.result.current.loadMix({
        project_id: 1, name: 'Silent', is_default: false, channels: {}, master_volume: 0, updated_at: '',
      });
    });
    expect(view.result.current.masterVolume).toBe(0);
    expect(invokeMock).toHaveBeenLastCalledWith('apply_stem_project_mix', { channels: [vocals], masterVolume: 0 });
  });
});
