/** The choices of a download, shared by the download form and Settings. */
import type { Translations } from '../../i18n';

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

/** Qualities of the formats that offer a choice; the others have only one. */
export const BITRATES: Record<string, readonly { id: string; label: string; desc: string }[]> = {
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

const DEFAULT_BITRATES: Record<string, string> = { mp3: '320k', opus: '160k', m4a: '256k', ogg: '192k' };

/** The quality a newly chosen format starts with. */
export const defaultBitrateFor = (format: string): string => DEFAULT_BITRATES[format] ?? '0';

export function folderLayouts(loc: Translations): { value: string; label: string }[] {
  return [
    { value: 'playlist', label: loc.urlImport.hierarchyAlbum },
    { value: 'artist_album', label: loc.urlImport.hierarchyArtistAlbum },
    { value: 'flat', label: loc.urlImport.hierarchyFlat },
  ];
}
