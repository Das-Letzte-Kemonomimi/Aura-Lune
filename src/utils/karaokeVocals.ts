/**
 * Muting the vocals of the playing track with whatever separated audio it has: stems that are
 * already playing, its separated stems, or a finished Stem Project.
 */
import { invoke } from '../api/ipc';
import type {
  StemChannel,
  StemMixerState,
  StemProject,
  StemProjectLiveMix,
  StemSeparationData,
} from '../types/analysis';
import type { PlaybackStatus } from '../types/playback';

/** Puts the sound back as it was. */
export type RestoreVocals = () => Promise<void>;

const KARAOKE_MIX: StemMixerState = {
  enabled: true,
  vocals_volume: 1,
  drums_volume: 1,
  bass_volume: 1,
  other_volume: 1,
  piano_volume: 1,
  guitar_volume: 1,
  vocals_mute: false,
  drums_mute: false,
  bass_mute: false,
  other_mute: false,
  piano_mute: false,
  guitar_mute: false,
  karaoke_mode: true,
};

const isVocal = (channel: StemChannel) => channel.id === 'vocals' || channel.parent_stem === 'vocals';

const muteVocalChannels = (channels: StemChannel[]) =>
  channels.map((channel) => (isVocal(channel) ? { ...channel, mute: true, solo: false } : channel));

const setMixer = (statePayload: StemMixerState) => invoke('set_stem_mixer_state', { statePayload });

const applyProjectMix = (channels: StemChannel[], masterVolume = 1) =>
  invoke('apply_stem_project_mix', { channels, masterVolume });

/** Goes back to the original file, unless the player has moved on to something else. */
async function leaveStems(trackId: number): Promise<void> {
  const now = await invoke<PlaybackStatus>('get_status');
  if (now.is_stems_active && now.current_track?.track_id === trackId) {
    await invoke('restore_original_track');
  }
}

/** Mutes the vocals of track `trackId`. `null` when it has no separated vocals to mute. */
export async function muteVocals(trackId: number): Promise<RestoreVocals | null> {
  const status = await invoke<PlaybackStatus>('get_status');
  const activeProjectId = status.is_stems_active ? status.active_stem_project_id : null;

  if (activeProjectId != null) {
    // The mix as it is heard, not as saved: faders may have been moved in Stem Studio.
    const mix = await invoke<StemProjectLiveMix | null>('get_stem_project_live_mix');
    if (!mix?.channels.some(isVocal)) return null;
    await applyProjectMix(muteVocalChannels(mix.channels), mix.master_volume);
    return async () => {
      const now = await invoke<PlaybackStatus>('get_status');
      if (now.active_stem_project_id === activeProjectId) await applyProjectMix(mix.channels, mix.master_volume);
    };
  }

  const previousMixer = await invoke<StemMixerState>('get_stem_mixer_state');
  if (status.is_stems_active) {
    await setMixer({ ...previousMixer, enabled: true, karaoke_mode: true });
    return async () => {
      await setMixer(previousMixer);
    };
  }

  const stems = await invoke<StemSeparationData | null>('get_track_stems', { trackId });
  if (stems) {
    // The mix is set first, so the vocals are never heard while the stems load.
    await setMixer(KARAOKE_MIX);
    try {
      await invoke('load_track_stems', { trackId });
    } catch (e: unknown) {
      // Stems loaded later take the current mixer: it must not stay muted.
      await setMixer(previousMixer);
      throw e;
    }
    return async () => {
      await leaveStems(trackId);
      await setMixer(previousMixer);
    };
  }

  const projects = await invoke<StemProject[]>('list_stem_projects');
  const project = projects.find(
    (p) => p.track_id === trackId && p.status === 'ready' && p.channels.some(isVocal),
  );
  if (!project) return null;
  await invoke('load_stem_project', { projectId: project.id });
  await applyProjectMix(muteVocalChannels(project.channels));
  return () => leaveStems(trackId);
}
