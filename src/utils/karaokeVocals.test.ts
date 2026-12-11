import { describe, expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { muteVocals } from './karaokeVocals';

const channel = (id: string, parent_stem?: string) => ({ id, parent_stem, volume: 1, mute: false, solo: false });
const previousMixer = { enabled: false, vocals_volume: 1, karaoke_mode: false };

/** Answers each command from `responses`; everything else resolves to nothing. */
function backend(responses: Record<string, unknown>) {
  invokeMock.mockImplementation((cmd: string) => Promise.resolve(responses[cmd]));
}

const calls = () => invokeMock.mock.calls.map(([cmd]) => cmd);
const argsOf = (cmd: string) => invokeMock.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);

const plainStatus = { is_stems_active: false, current_track: { track_id: 7 } };

describe('muteVocals', () => {
  it('reports a track without separated vocals and changes nothing', async () => {
    backend({ get_status: plainStatus, get_stem_mixer_state: previousMixer, get_track_stems: null, list_stem_projects: [] });
    expect(await muteVocals(7)).toBeNull();
    expect(calls()).not.toContain('set_stem_mixer_state');
    expect(calls()).not.toContain('load_stem_project');
  });

  it('mutes before loading separated stems, then goes back to the original', async () => {
    backend({ get_status: plainStatus, get_stem_mixer_state: previousMixer, get_track_stems: { track_id: 7 } });
    const restore = await muteVocals(7);
    expect(calls().indexOf('set_stem_mixer_state')).toBeLessThan(calls().indexOf('load_track_stems'));
    expect(argsOf('set_stem_mixer_state')[0].statePayload.karaoke_mode).toBe(true);

    backend({ get_status: { is_stems_active: true, current_track: { track_id: 7 } } });
    await restore!();
    expect(calls()).toContain('restore_original_track');
    expect(argsOf('set_stem_mixer_state')[1].statePayload).toEqual(previousMixer);
  });

  it('puts the mixer back when the stems fail to load', async () => {
    backend({ get_status: plainStatus, get_stem_mixer_state: previousMixer, get_track_stems: { track_id: 7 } });
    const answer = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'load_track_stems' ? Promise.reject(new Error('stem file missing')) : answer(cmd),
    );
    await expect(muteVocals(7)).rejects.toThrow('stem file missing');
    // Otherwise the next stems loaded would still have their vocals muted.
    expect(argsOf('set_stem_mixer_state').at(-1).statePayload).toEqual(previousMixer);
  });

  it('does not restart the next song when the player has moved on', async () => {
    backend({ get_status: plainStatus, get_stem_mixer_state: previousMixer, get_track_stems: { track_id: 7 } });
    const restore = await muteVocals(7);
    backend({ get_status: { is_stems_active: false, current_track: { track_id: 8 } } });
    await restore!();
    expect(calls()).not.toContain('restore_original_track');
  });

  it('uses a finished Stem Project and mutes every vocal channel', async () => {
    const channels = [channel('vocals_lead', 'vocals'), channel('vocals'), channel('drums')];
    backend({
      get_status: plainStatus,
      get_stem_mixer_state: previousMixer,
      get_track_stems: null,
      list_stem_projects: [{ id: 3, track_id: 7, status: 'ready', channels }],
    });
    expect(await muteVocals(7)).not.toBeNull();
    expect(argsOf('load_stem_project')[0]).toEqual({ projectId: 3 });
    expect(argsOf('apply_stem_project_mix')[0].channels.map((c: { mute: boolean }) => c.mute)).toEqual([true, true, false]);
  });

  it('mutes inside a Stem Project that is already playing and puts back the mix as it was heard', async () => {
    // Faders moved in Stem Studio without saving the project.
    const channels = [channel('vocals'), { ...channel('bass'), volume: 0.3 }];
    const status = { is_stems_active: true, active_stem_project_id: 3, current_track: { track_id: 7 } };
    backend({ get_status: status, get_stem_project_live_mix: { channels, master_volume: 0.6 } });
    const restore = await muteVocals(7);
    await restore!();
    const [muted, restored] = argsOf('apply_stem_project_mix');
    expect(muted.channels.map((c: { mute: boolean }) => c.mute)).toEqual([true, false]);
    expect(muted.channels[1].volume).toBe(0.3);
    expect(muted.masterVolume).toBe(0.6);
    expect(restored).toEqual({ channels, masterVolume: 0.6 });
    expect(calls()).not.toContain('restore_original_track');
  });
});
