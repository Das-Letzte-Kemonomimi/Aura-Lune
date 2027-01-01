// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import { livePlayback } from '../../../state/livePlayback';
import type { StemChannel, StemProject, StemProjectMix } from '../../../types/analysis';
import { DEFAULT_MIX, useStemProjectStudio } from './useStemProjectStudio';

type Handler = (event: { payload: unknown }) => void;
const listeners = vi.hoisted(() => new Map<string, Handler>());
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, handler: Handler) => {
    listeners.set(name, handler);
    return Promise.resolve(() => {});
  }),
}));

const loc = getTranslations('en');
const vocals = { id: 'vocals', volume: 0.75, pan: 0, mute: false, solo: false } as StemChannel;
const project = (id: number) => ({ id, track_id: id * 10, title: `Project ${id}`, status: 'ready', channels: [vocals] }) as StemProject;

beforeEach(() => {
  invokeMock.mockImplementation(async (command: string, args?: { projectId: number }) => {
    if (command === 'get_stem_project') return project(args!.projectId);
    return command === 'get_stem_project_mixes' ? [] : undefined;
  });
});
afterEach(() => {
  cleanup();
  livePlayback.reset();
});

const opened = {
  projectId: 1,
  isPlaying: false,
  currentTimeMs: 0,
  playingTrackId: null as number | null,
  playingProjectId: null as number | null,
};
/** Lets the queued fetch, its answers and the effects that follow them run. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const calls = (name: string) => invokeMock.mock.calls.filter(([command]) => command === name);

async function renderStudio(props = opened) {
  const view = renderHook((props: typeof opened) => useStemProjectStudio({ ...props, loc }), { initialProps: props });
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

    view.unmount();
    await renderStudio();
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

  const withSavedMix = (mix: Partial<StemProjectMix>) =>
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_stem_project') return project(1);
      return command === 'get_stem_project_mixes' ? [{ project_id: 1, channels: {}, master_volume: 1, ...mix }] : undefined;
    });

  it('goes back to the default mix, and says so', async () => {
    withSavedMix({ name: 'Karaoke', channels: { vocals: { volume: 0, pan: 0, mute: true, solo: false } } });
    const view = await renderStudio();
    act(() => view.result.current.loadMix('Karaoke'));
    expect(view.result.current.mix.channels[0].mute).toBe(true);

    act(() => view.result.current.loadMix(DEFAULT_MIX));
    expect(view.result.current.activeMixName).toBe(DEFAULT_MIX);
    expect(view.result.current.mix.channels).toEqual([vocals]);
  });

  it('a mix saved with master volume 0 loads as 0', async () => {
    withSavedMix({ name: 'Silent', master_volume: 0 });
    const view = await renderStudio();
    act(() => {
      view.result.current.loadMix('Silent');
    });
    expect(view.result.current.mix.master_volume).toBe(0);
    expect(invokeMock).toHaveBeenLastCalledWith('apply_stem_project_mix', { channels: [vocals], masterVolume: 0 });
  });

  it.each([
    ['another song plays', { playingTrackId: 99 }, 0],
    ['a song without an id plays', {}, 0],
    ['another project plays', { playingTrackId: 99, playingProjectId: 2 }, 0],
    ['the song of the project plays', { playingTrackId: 10 }, 180_000],
    ['the project itself plays', { playingProjectId: 1 }, 180_000],
  ])('when %s, the stems start at the right position', async (_case, playing, expected) => {
    livePlayback.publish({ positionMs: 180_000 });
    await renderStudio({ ...opened, ...playing });
    expect(calls('load_stem_project')[0][1].seekPositionMs).toBe(expected);
  });

  it('saving a mix keeps the faders and lists the new mix', async () => {
    const view = await renderStudio();
    act(() => view.result.current.changeChannel('vocals', () => ({ volume: 0.2, mute: true })));

    const saved = { project_id: 1, name: 'Karaoke' } as StemProjectMix;
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_stem_project') return { ...project(1), active_mix_name: 'Default (0 dB)' };
      return command === 'get_stem_project_mixes' ? [saved] : undefined;
    });
    await act(async () => {
      expect(await view.result.current.saveMix('Karaoke')).toBe(true);
    });
    await settle();

    expect(view.result.current.mix.channels).toEqual([{ ...vocals, volume: 0.2, mute: true }]);
    expect(view.result.current.activeMixName).toBe('Karaoke');
    expect(view.result.current.mixes).toEqual([saved]);
  });

  it('sends the mix on screen again after the stems are reloaded', async () => {
    const view = await renderStudio();
    act(() => {
      view.result.current.changeMix((mix) => ({ ...mix, master_volume: 0.5 }));
      view.result.current.changeChannel('vocals', () => ({ volume: 0.2, mute: true }));
    });
    invokeMock.mockClear();
    await act(() => view.result.current.switchToStems(true));

    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual(['load_stem_project', 'apply_stem_project_mix']);
    expect(invokeMock).toHaveBeenLastCalledWith('apply_stem_project_mix', {
      channels: [{ ...vocals, volume: 0.2, mute: true }],
      masterVolume: 0.5,
    });
  });

  it('shows why a separation failed', async () => {
    invokeMock.mockImplementation(async (command: string) =>
      command === 'get_stem_project' ? { ...project(1), status: 'separating', progress: 0.4 } : [],
    );
    const view = await renderStudio();
    act(() =>
      listeners.get('auralune://stem-project-progress')?.({
        payload: { project_id: 1, status: 'failed', progress: 0, message: 'Disk full' },
      }),
    );
    expect(view.result.current.project?.status).toBe('failed');
    expect(view.result.current.error).toBe('Disk full');
  });

  it('stops saying that a ZIP is being made when it fails', async () => {
    const view = await renderStudio();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'pick_save_destination') return '/out/stems.zip';
      throw new Error('disk full');
    });
    await act(() => view.result.current.exportZip());
    expect(view.result.current.exportNotice).toBeNull();
    expect(view.result.current.error).toContain('disk full');
  });
});
