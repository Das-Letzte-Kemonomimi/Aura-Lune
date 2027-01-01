import type { CatalogItemKind } from '../types/integrations';
import { isStreamUri } from './radioStation';

export const PROVIDER_URI_PREFIX = 'auralune-provider://';

export interface ParsedProviderUri {
  providerId: string;
  kind: CatalogItemKind | string;
  externalId: string;
}

export function isProviderUri(uri: string | null | undefined): boolean {
  return Boolean(uri?.startsWith(PROVIDER_URI_PREFIX));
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
  return encodeURIComponent(raw).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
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
  const match = /^auralune-provider:\/\/([^/]+)\/([^/]+)\/(.+)$/.exec(uri ?? '');
  const [providerId, kind, encodedId] = (match ?? []).slice(1).map((part) => part.trim());
  if (!providerId || !kind || !encodedId) return null;
  return { providerId, kind, externalId: decodeProviderSegment(encodedId) };
}
