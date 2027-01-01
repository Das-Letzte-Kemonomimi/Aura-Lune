import { Coffee, Headphones, type Icon, Mic2, Rocket, Speaker } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import type { TrackRecord } from '../../../types/player';
import type { DspCombinationInfo } from '../../dsp/DspStudioView';
import { formatSampleRate, trackBitrateKbps } from '../../library/sections/trackModel';
import type { PlayerViewProps } from '../PlayerView';

/** What the display footer gives up to stay on one line: key and BPM, then the names of the
 * unselected waveform styles, then the lamps that are off, then the single line itself. */
export const DISPLAY_FOOTER_STEPS = ['', 'key', 'key styles', 'key styles unlit', 'key styles unlit wrap'] as const;

const two = (n: number) => String(n).padStart(2, '0');

/** Counter digits: time played, or time left in the song. Hours appear only when needed. */
export function counterText(positionSec: number, durationMs: number | null, remaining: boolean): string {
  const total = remaining ? Math.max(0, Math.floor((durationMs ?? 0) / 1000) - positionSec) : Math.max(0, positionSec);
  const hours = Math.floor(total / 3600);
  const clock = `${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
  return hours > 0 ? `${hours}:${clock}` : clock;
}

/** The file format for the display, e.g. `FLAC 24/96 kHz` or `MP3 320 kbps`; `null` when unknown. */
export function formatReadout(track: TrackRecord | null | undefined): string | null {
  if (!track?.format) return null;
  const format = track.format.toUpperCase();
  if (track.bit_depth && track.sample_rate) return `${format} ${track.bit_depth}/${formatSampleRate(track.sample_rate)}`;
  const kbps = trackBitrateKbps(track);
  return kbps ? `${format} ${kbps} kbps` : format;
}

/** Total speed and pitch change for the DSP lamp, e.g. `1.25x +3.9 st`; empty when neither is changed. */
export function dspChangeText(dsp: DspCombinationInfo): string {
  const parts: string[] = [];
  if (Math.abs(dsp.totalSpeedRatio - 1) > 0.005) parts.push(`${dsp.totalSpeedRatio.toFixed(2)}x`);
  if (Math.abs(dsp.totalPitchSemitones) > 0.005) {
    parts.push(`${dsp.totalPitchSemitones > 0 ? '+' : ''}${dsp.totalPitchSemitones.toFixed(1)} st`);
  }
  return parts.join(' ');
}

/** The decks of the display, in the order of the switch and of the V key on the full player. */
export const VISUAL_MODES: readonly NowPlayingVisualMode[] = ['cover', 'turntable', 'tape', 'vumeter'];

export function visualModeItems(loc: Translations): { value: NowPlayingVisualMode; label: string }[] {
  const names: Record<NowPlayingVisualMode, string> = {
    cover: loc.player.displayCover,
    turntable: loc.player.displayVinyl,
    tape: loc.player.displayTape,
    vumeter: 'VU',
  };
  return VISUAL_MODES.map((value) => ({ value, label: names[value] }));
}

type Vibe = Parameters<PlayerViewProps['handleApplyDspVibe']>[0];

/** The one-click sound presets. */
export function vibeItems(loc: Translations): { id: Vibe; icon: Icon; label: string; desc: string }[] {
  const t = loc.quickVibes;
  return [
    { id: 'nightcore', icon: Rocket, label: t.nightcore, desc: t.nightcoreDesc },
    { id: 'slowed', icon: Coffee, label: t.slowed, desc: t.slowedDesc },
    { id: 'vocal', icon: Mic2, label: t.vocal, desc: t.vocalDesc },
    { id: 'bass', icon: Speaker, label: t.bass, desc: t.bassDesc },
    { id: 'flat', icon: Headphones, label: t.flat, desc: t.flatDesc },
  ];
}

/** The playing song as the lyrics views look it up. */
export function lyricsTrack(
  player: Pick<
    PlayerViewProps,
    'status' | 'currentAlbum' | 'currentPlayingTrack' | 'effectiveDisplayTitle' | 'effectiveDisplayArtist' | 'filePath'
  >,
) {
  const { status, currentAlbum, currentPlayingTrack, effectiveDisplayTitle, effectiveDisplayArtist, filePath } = player;
  return {
    trackTitle: effectiveDisplayTitle,
    trackArtist: effectiveDisplayArtist,
    trackAlbum: currentAlbum?.title || status.current_track?.album || null,
    trackPath: currentPlayingTrack?.path || status.current_track?.uri || filePath || null,
    durationSec: status.duration_ms ? status.duration_ms / 1000 : null,
  };
}
