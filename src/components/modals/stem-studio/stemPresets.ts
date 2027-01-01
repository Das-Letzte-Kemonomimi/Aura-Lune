import type { Translations } from '../../../i18n';
import type { StemChannel } from '../../../types/analysis';

interface StemPreset {
  label: keyof Translations['stems'];
  /** Which channels it solos or mutes; the others play. */
  effect: 'solo' | 'mute';
  on: (channel: StemChannel) => boolean;
}

const hasId = (...ids: string[]) => (channel: StemChannel) => ids.includes(channel.id);
const isVocal = hasId('lead_vocal', 'backing_vocals', 'vocals');
const isDrum = (channel: StemChannel) => channel.parent_stem === 'drums' || channel.id === 'drums';
const isGuitar = (channel: StemChannel) =>
  channel.parent_stem === 'guitars' || hasId('guitar', 'lead_guitar', 'rhythm_guitar', 'acoustic_guitar')(channel);

/** One-click stem mixes, in the order of the preset grid. */
export const STEM_PRESETS = [
  { label: 'karaokeMode', effect: 'mute', on: hasId('lead_vocal', 'vocals') },
  { label: 'acapellaSolo', effect: 'solo', on: isVocal },
  { label: 'drumsOnly', effect: 'solo', on: isDrum },
  { label: 'rhythmDrumsBass', effect: 'solo', on: (channel) => isDrum(channel) || channel.id === 'bass' },
  { label: 'instrumental', effect: 'mute', on: isVocal },
  { label: 'practiceNoGuitar', effect: 'mute', on: isGuitar },
] as const satisfies readonly StemPreset[];

export const applyStemPreset = (channel: StemChannel, { effect, on }: StemPreset): StemChannel => ({
  ...channel,
  volume: 0.75,
  mute: false,
  solo: false,
  [effect]: on(channel),
});
