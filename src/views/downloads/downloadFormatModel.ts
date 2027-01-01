/** The choices of a download, shared by the download form and Settings. */
import type { Translations } from '../../i18n';
import { fmt } from '../../utils/fmt';

export function downloadFormats(loc: Translations): readonly { id: string; name: string; desc: string }[] {
  return [
    { id: 'original', name: loc.urlImport.formatOriginal, desc: loc.urlImport.formatOriginalDesc },
    { id: 'flac', name: 'FLAC', desc: loc.urlImport.formatFlacDesc },
    { id: 'opus', name: 'OPUS', desc: loc.urlImport.formatOpusDesc },
    { id: 'm4a', name: 'M4A', desc: loc.urlImport.formatM4aDesc },
    { id: 'mp3', name: 'MP3', desc: loc.urlImport.formatMp3Desc },
    { id: 'ogg', name: 'OGG', desc: loc.downloads.formatOggDesc },
    { id: 'wav', name: 'WAV', desc: loc.downloads.formatWavDesc },
  ];
}

/** Formats that store the sound without loss, and so cannot be smaller than what they are given. */
const LOSSLESS_FORMATS = new Set(['flac', 'wav']);

/**
 * What converting a download to `format` costs, or `null` for Original, which converts nothing.
 * Sites send audio that is already compressed: a lossless format only makes the file bigger, and
 * another lossy one compresses the sound a second time.
 */
export function formatQualityNote(loc: Translations, format: string): string | null {
  if (format === 'original') return null;
  const chosen = downloadFormats(loc).find((f) => f.id === format);
  if (!chosen) return null;
  const template = LOSSLESS_FORMATS.has(format) ? loc.downloads.formatNoteLossless : loc.downloads.formatNoteReencode;
  return fmt(template, chosen.name, loc.urlImport.formatOriginal);
}

/** Qualities of the formats that offer a choice; the others have only one. */
export const BITRATES: Partial<Record<string, readonly { id: string; label: string; desc: string }[]>> = {
  mp3: [
    { id: '320k', label: '320 kbps (CBR)', desc: 'Studio' },
    { id: '256k', label: '256 kbps (CBR)', desc: 'High' },
    { id: '192k', label: '192 kbps (CBR)', desc: 'Standard' },
    { id: '0', label: 'V0 VBR (~245k)', desc: 'Variable' },
  ],
  opus: [
    { id: '160k', label: '160 kbps (Studio)', desc: 'Transparent Hi-Fi' },
    { id: '128k', label: '128 kbps (Standard)', desc: 'Optimal' },
    { id: '96k', label: '96 kbps (Compact)', desc: 'Light' },
  ],
  m4a: [
    { id: '256k', label: '256 kbps (AAC)', desc: 'iTunes Plus' },
    { id: '192k', label: '192 kbps (AAC)', desc: 'Standard' },
    { id: '128k', label: '128 kbps (AAC)', desc: 'Compact' },
  ],
  ogg: [
    { id: '256k', label: '256 kbps (Vorbis)', desc: 'High' },
    { id: '192k', label: '192 kbps (Vorbis)', desc: 'Standard' },
    { id: '128k', label: '128 kbps (Vorbis)', desc: 'Compact' },
  ],
};

const DEFAULT_BITRATES: Partial<Record<string, string>> = { mp3: '320k', opus: '160k', m4a: '256k', ogg: '192k' };

/** The quality a newly chosen format starts with. */
export const defaultBitrateFor = (format: string): string => DEFAULT_BITRATES[format] ?? '0';

export function folderLayouts(loc: Translations): { value: string; label: string }[] {
  return [
    { value: 'playlist', label: loc.urlImport.hierarchyAlbum },
    { value: 'artist_album', label: loc.urlImport.hierarchyArtistAlbum },
    { value: 'flat', label: loc.urlImport.hierarchyFlat },
  ];
}
