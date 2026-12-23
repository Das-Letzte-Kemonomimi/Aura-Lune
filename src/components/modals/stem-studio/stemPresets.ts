import type { StemChannel } from '../../../types/analysis';

/** A channel as a quick preset (karaoke, acapella, …) sets it. An unknown preset resets the channel. */
export function applyStemPreset(ch: StemChannel, presetType: string): StemChannel {
  let mute = false;
  let solo = false;
  const volume = 0.75;

  switch (presetType) {
    case 'karaoke':
      if (ch.id === 'lead_vocal' || ch.id === 'vocals') mute = true;
      break;
    case 'acapella':
      if (ch.id === 'lead_vocal' || ch.id === 'backing_vocals' || ch.id === 'vocals')
        solo = true;
      break;
    case 'drums_only':
      if (ch.parent_stem === 'drums' || ch.id === 'drums') solo = true;
      break;
    case 'rhythm_section':
      if (
        ch.parent_stem === 'drums' ||
        ch.id === 'drums' ||
        ch.id === 'bass'
      )
        solo = true;
      break;
    case 'instrumental':
      if (
        ch.id === 'lead_vocal' ||
        ch.id === 'backing_vocals' ||
        ch.id === 'vocals'
      )
        mute = true;
      break;
    case 'practice_guitar':
      if (
        ch.parent_stem === 'guitars' ||
        ch.id === 'guitar' ||
        ch.id === 'lead_guitar' ||
        ch.id === 'rhythm_guitar' ||
        ch.id === 'acoustic_guitar'
      )
        mute = true;
      break;
    default:
      break;
  }

  return { ...ch, volume, mute, solo };
}
