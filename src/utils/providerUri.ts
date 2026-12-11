import type { CatalogItemKind } from '../types/integrations';
import { isStreamUri } from './radioStation';

export const PROVIDER_URI_PREFIX = 'auralune-provider://';

export interface ParsedProviderUri {
  providerId: string;
  kind: CatalogItemKind | string;
  externalId: string;
}

export function isProviderUri(uri: string | null | undefined): boolean {
  return Boolean(uri && uri.startsWith(PROVIDER_URI_PREFIX));
}

/** A provider track or a radio address: audio with no file of the user's own behind it. */
export function isRemoteUri(uri: string | null | undefined): boolean {
  return isProviderUri(uri) || isStreamUri(uri);
}

/**
 * Mirrors Rust `providers::encode_uri_segment` (`[A-Za-z0-9\-_.~]` unescaped;
 * all other UTF-8 bytes uppercase percent-encoded, including `'`, `(`, `)`, `*`, `!`).
 */
export function encodeProviderSegment(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let out = '';
  for (const byte of bytes) {
    const isUnreserved =
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      (byte >= 0x30 && byte <= 0x39) ||
      byte === 0x2d ||
      byte === 0x5f ||
      byte === 0x2e ||
      byte === 0x7e;
    out += isUnreserved
      ? String.fromCharCode(byte)
      : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

export function decodeProviderSegment(encoded: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

export function buildProviderTrackUri(providerId: string, id: string): string {
  return `${PROVIDER_URI_PREFIX}${providerId}/track/${encodeProviderSegment(id)}`;
}

export function parseProviderUri(uri: string | null | undefined): ParsedProviderUri | null {
  if (!uri || !uri.startsWith(PROVIDER_URI_PREFIX)) return null;
  const rest = uri.slice(PROVIDER_URI_PREFIX.length);
  const firstSlash = rest.indexOf('/');
  if (firstSlash <= 0) return null;
  const secondSlash = rest.indexOf('/', firstSlash + 1);
  if (secondSlash <= firstSlash + 1) return null;
  const providerId = rest.slice(0, firstSlash).trim();
  const kind = rest.slice(firstSlash + 1, secondSlash).trim();
  const encodedId = rest.slice(secondSlash + 1).trim();
  if (!providerId || !kind || !encodedId) return null;
  return {
    providerId,
    kind,
    externalId: decodeProviderSegment(encodedId),
  };
}
