import { useEffect, useState } from 'react';
import { isMediaProtocolUrl } from '../utils/mediaUrl';

const MAX_CACHED_REMOTE_COVERS = 200;
const REMOTE_COVER_TIMEOUT_MS = 20_000;
/** When to ask again for a cover that failed: the network or the provider may only be slow. */
const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];

const loadedCoverCache = new Set<string>();
const inFlightCoverLoads = new Map<string, Promise<'loaded' | 'error'>>();

export interface UsePreloadedCoverOptions {
  /** Desired cover URL (local asset, custom protocol, remote URL, or null). */
  targetUrl: string | null | undefined;
  /** Local fallback URL to show if a remote target has no prior cover or fails to load. */
  fallbackUrl?: string | null;
  /** Identifies the playback context (e.g. radio station URL) so switching stations clears stale song art. */
  contextKey?: string | number | null;
}

export interface UsePreloadedCoverResult {
  coverUrl: string | null;
  isLoading: boolean;
}

interface PreloadedCoverState {
  displayedUrl: string | null;
  contextKey: string | number | null;
  failedUrl: string | null;
}

export function isRemoteCoverUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

/**
 * Whether a cover has to load over the network before it can be shown. That includes the covers
 * of streamed songs, which the app fetches itself: their address stays the same once they are
 * there, so an image that failed would never ask again.
 */
function needsPreload(url: string | null): url is string {
  return isMediaProtocolUrl(url) ? Boolean(url?.includes('/provider-cover/')) : isRemoteCoverUrl(url);
}

/** Clears the in-memory cache of preloaded remote cover URLs (intended for tests). */
export function clearPreloadedCoverCache(): void {
  loadedCoverCache.clear();
  inFlightCoverLoads.clear();
}

function recordLoadedCover(url: string): void {
  if (loadedCoverCache.has(url)) {
    loadedCoverCache.delete(url);
  } else if (loadedCoverCache.size >= MAX_CACHED_REMOTE_COVERS) {
    const oldest = loadedCoverCache.values().next().value;
    if (oldest !== undefined) {
      loadedCoverCache.delete(oldest);
    }
  }
  loadedCoverCache.add(url);
}

function preloadRemoteCover(url: string): Promise<'loaded' | 'error'> {
  if (loadedCoverCache.has(url)) {
    return Promise.resolve('loaded');
  }
  const existing = inFlightCoverLoads.get(url);
  if (existing) {
    return existing;
  }

  const promise = new Promise<'loaded' | 'error'>((resolve) => {
    if (typeof Image === 'undefined') {
      resolve('error');
      return;
    }

    const img = new Image();
    let settled = false;

    const finish = (outcome: 'loaded' | 'error') => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      img.onload = null;
      img.onerror = null;
      inFlightCoverLoads.delete(url);
      if (outcome === 'loaded') {
        recordLoadedCover(url);
      }
      resolve(outcome);
    };

    const timerId = window.setTimeout(() => finish('error'), REMOTE_COVER_TIMEOUT_MS);

    img.onload = () => {
      if (typeof img.decode === 'function') {
        void img.decode().catch(() => undefined).then(() => finish('loaded'));
      } else {
        finish('loaded');
      }
    };
    img.onerror = () => finish('error');
    img.src = url;
  });

  inFlightCoverLoads.set(url, promise);
  return promise;
}

/**
 * Holds the currently visible cover until a newly requested remote URL finishes loading (and
 * decoding), exposing `isLoading` so cover views can show a loading indicator without flashing
 * blank or switching prematurely. A cover that fails is asked for a few more times, silently.
 */
export function usePreloadedCover({
  targetUrl,
  fallbackUrl = null,
  contextKey = null,
}: UsePreloadedCoverOptions): UsePreloadedCoverResult {
  const normalizedTarget = targetUrl?.trim() ? targetUrl.trim() : null;
  const normalizedFallback = fallbackUrl?.trim() ? fallbackUrl.trim() : null;
  const normalizedContext = contextKey ?? null;
  const isRemoteTarget = needsPreload(normalizedTarget);
  const isCached = isRemoteTarget && loadedCoverCache.has(normalizedTarget);

  const [state, setState] = useState<PreloadedCoverState>(() => ({
    displayedUrl: isRemoteTarget
      ? (isCached ? normalizedTarget : normalizedFallback)
      : normalizedTarget,
    contextKey: normalizedContext,
    failedUrl: null,
  }));

  useEffect(() => {
    if (!isRemoteTarget) {
      setState((prev) => {
        if (
          prev.displayedUrl === normalizedTarget &&
          prev.contextKey === normalizedContext &&
          prev.failedUrl === null
        ) {
          return prev;
        }
        return {
          displayedUrl: normalizedTarget,
          contextKey: normalizedContext,
          failedUrl: null,
        };
      });
      return;
    }

    if (loadedCoverCache.has(normalizedTarget)) {
      setState((prev) => {
        if (
          prev.displayedUrl === normalizedTarget &&
          prev.contextKey === normalizedContext &&
          prev.failedUrl === null
        ) {
          return prev;
        }
        return {
          displayedUrl: normalizedTarget,
          contextKey: normalizedContext,
          failedUrl: null,
        };
      });
      return;
    }

    let cancelled = false;
    let retryTimer: number | undefined;
    const load = (attempt: number) => {
      void preloadRemoteCover(normalizedTarget).then((outcome) => {
        if (cancelled) return;
        if (outcome === 'loaded') {
          setState({
            displayedUrl: normalizedTarget,
            contextKey: normalizedContext,
            failedUrl: null,
          });
          return;
        }
        setState({
          displayedUrl: normalizedFallback,
          contextKey: normalizedContext,
          failedUrl: normalizedTarget,
        });
        if (attempt < RETRY_DELAYS_MS.length) {
          retryTimer = window.setTimeout(() => load(attempt + 1), RETRY_DELAYS_MS[attempt]);
        }
      });
    };
    load(0);

    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [isRemoteTarget, normalizedTarget, normalizedFallback, normalizedContext]);

  if (!isRemoteTarget) {
    return { coverUrl: normalizedTarget, isLoading: false };
  }

  if (isCached) {
    return { coverUrl: normalizedTarget, isLoading: false };
  }

  const sameContext = state.contextKey === normalizedContext;
  if (sameContext && state.failedUrl === normalizedTarget) {
    return { coverUrl: normalizedFallback, isLoading: false };
  }

  const baselineCover = sameContext ? state.displayedUrl : normalizedFallback;
  return {
    coverUrl: baselineCover,
    isLoading: true,
  };
}
