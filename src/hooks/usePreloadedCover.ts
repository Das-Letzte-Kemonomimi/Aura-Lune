import { useEffect, useState } from 'react';
import { isMediaProtocolUrl } from '../utils/mediaUrl';
import { isStreamUri } from '../utils/radioStation';

const MAX_CACHED_REMOTE_COVERS = 200;
const REMOTE_COVER_TIMEOUT_MS = 20_000;
/** When to ask again for a cover that failed: the network or the provider may only be slow. */
const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];

const loadedCovers = new Set<string>();
const coversOnTheWay = new Map<string, Promise<boolean>>();

/**
 * Whether a cover has to load over the network before it can be shown. That includes the covers
 * of streamed songs, which the app fetches itself: their address stays the same once they are
 * there, so an image that failed would never ask again.
 */
const needsPreload = (url: string): boolean =>
  isMediaProtocolUrl(url) ? url.includes('/provider-cover/') : isStreamUri(url);

/** Clears the in-memory cache of preloaded remote cover URLs (intended for tests). */
export function clearPreloadedCoverCache(): void {
  loadedCovers.clear();
  coversOnTheWay.clear();
}

function rememberLoaded(url: string): void {
  loadedCovers.add(url);
  const [oldest] = loadedCovers;
  if (loadedCovers.size > MAX_CACHED_REMOTE_COVERS) loadedCovers.delete(oldest);
}

/** Loads and decodes a cover. Answers whether it can be shown. */
async function loadCover(url: string): Promise<boolean> {
  const isLoaded = await new Promise<boolean>((resolve) => {
    const image = new Image();
    setTimeout(() => resolve(false), REMOTE_COVER_TIMEOUT_MS);
    image.onload = () => void image.decode().then(() => resolve(true), () => resolve(true));
    image.onerror = () => resolve(false);
    image.src = url;
  });
  coversOnTheWay.delete(url);
  if (isLoaded) rememberLoaded(url);
  return isLoaded;
}

function preloadCover(url: string): Promise<boolean> {
  const loading = coversOnTheWay.get(url) ?? loadCover(url);
  coversOnTheWay.set(url, loading);
  return loading;
}

export interface UsePreloadedCoverOptions {
  /** Desired cover URL (local asset, custom protocol, remote URL, or null). */
  targetUrl: string | null | undefined;
  /** Local fallback URL to show if a remote target has no prior cover or fails to load. */
  fallbackUrl?: string | null;
  /** Identifies the playback context (e.g. radio station URL) so switching stations clears stale song art. */
  contextKey: string | null | undefined;
}

/**
 * Holds the currently visible cover until a newly requested remote URL finishes loading (and
 * decoding), exposing `isLoading` so cover views can show a loading indicator without flashing
 * blank or switching prematurely. A cover that fails is asked for a few more times, silently.
 */
export function usePreloadedCover({ targetUrl, fallbackUrl, contextKey }: UsePreloadedCoverOptions) {
  const target = targetUrl?.trim() || null;
  const fallback = fallbackUrl?.trim() || null;
  const isReady = target === null || !needsPreload(target) || loadedCovers.has(target);
  /** What was shown last, and the address that failed then. */
  const [shown, setShown] = useState({
    url: isReady ? target : fallback,
    failedUrl: null as string | null,
    contextKey,
  });

  useEffect(() => {
    if (isReady) {
      setShown((prev) =>
        prev.url === target && prev.failedUrl === null && prev.contextKey === contextKey
          ? prev
          : { url: target, failedUrl: null, contextKey },
      );
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const load = async (attempt: number) => {
      const isLoaded = await preloadCover(target);
      if (cancelled) return;
      setShown({ url: isLoaded ? target : fallback, failedUrl: isLoaded ? null : target, contextKey });
      if (!isLoaded && attempt < RETRY_DELAYS_MS.length) {
        retryTimer = setTimeout(() => void load(attempt + 1), RETRY_DELAYS_MS[attempt]);
      }
    };
    void load(0);
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
  }, [isReady, target, fallback, contextKey]);

  if (isReady) return { coverUrl: target, isLoading: false };
  if (shown.contextKey !== contextKey) return { coverUrl: fallback, isLoading: true };
  return shown.failedUrl === target
    ? { coverUrl: fallback, isLoading: false }
    : { coverUrl: shown.url, isLoading: true };
}
