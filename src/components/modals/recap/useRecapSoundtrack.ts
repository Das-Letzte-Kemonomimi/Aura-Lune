import { useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { PlaybackStatus } from '../../../types/playback';
import { soundtrackStartSec } from './recapStoryModel';
import { buildMediaUrl } from '../../../utils/mediaUrl';

export const SOUNDTRACK_FADE_MS = 600;
export const SOUNDTRACK_VOLUME = 0.8;

/** The media-protocol URL of a library track: served by id, never by path. */
export function soundtrackUrl(trackId: number): string {
  return buildMediaUrl(`/audio/track/${trackId}`);
}

/** One track of the soundtrack: its element and the running fade. */
interface Channel {
  audio: HTMLAudioElement;
  fade: number | null;
}

/** Ramps a channel to `target` over `ms`; a new fade on the same channel replaces the running one. */
function fadeChannel(channel: Channel, target: number, ms: number): Promise<void> {
  if (channel.fade !== null) cancelAnimationFrame(channel.fade);
  const from = channel.audio.volume;
  const startedAt = performance.now();
  return new Promise((resolve) => {
    const step = (now: number) => {
      const t = ms <= 0 ? 1 : Math.min(1, (now - startedAt) / ms);
      channel.audio.volume = from + (target - from) * t;
      if (t < 1) {
        channel.fade = requestAnimationFrame(step);
        return;
      }
      channel.fade = null;
      resolve();
    };
    channel.fade = requestAnimationFrame(step);
  });
}

/** A new element for `trackId`, muted, seeking to the chorus once it knows its length. */
function openChannel(trackId: number): Channel {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.volume = 0;
  audio.addEventListener('loadedmetadata', () => (audio.currentTime = soundtrackStartSec(audio.duration)), {
    once: true,
  });
  audio.src = soundtrackUrl(trackId);
  return { audio, fade: null };
}

function closeChannel(channel: Channel) {
  if (channel.fade !== null) cancelAnimationFrame(channel.fade);
  channel.fade = null;
  channel.audio.pause();
  channel.audio.removeAttribute('src');
  channel.audio.load();
}

function startChannel(channel: Channel) {
  Promise.resolve(channel.audio.play()).catch((e: unknown) =>
    console.warn('Recap soundtrack could not start:', errorMessage(e)),
  );
  void fadeChannel(channel, SOUNDTRACK_VOLUME, SOUNDTRACK_FADE_MS);
}

export interface RecapSoundtrackOptions {
  /** The listener turned the soundtrack on. */
  enabled: boolean;
  /** The library track for the current slide; a change crossfades to it. */
  trackId: number | null;
  /** The story is held or paused: the music waits too. */
  paused: boolean;
}

/**
 * The optional Recap soundtrack. It plays top tracks through a WebView `<audio>` element fed by the
 * media protocol, so the engine's queue, MPRIS and play counts are never touched. While it is on,
 * the main player is paused, and it resumes on close only if it was playing before.
 */
export function useRecapSoundtrack({ enabled, trackId, paused }: RecapSoundtrackOptions) {
  const channelRef = useRef<Channel | null>(null);

  // Pause the main player while the soundtrack is on; resume it afterwards only if we paused it.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const job = (async () => {
      try {
        const status = await invoke<PlaybackStatus>('get_status');
        if (cancelled || status?.state !== 'Playing') return false;
        await invoke('pause');
        return true;
      } catch (e: unknown) {
        console.warn('Recap soundtrack could not pause the player:', errorMessage(e));
        return false;
      }
    })();
    return () => {
      cancelled = true;
      void job.then((didPause) => {
        if (!didPause) return;
        Promise.resolve(invoke('play')).catch((e: unknown) =>
          console.warn('Recap soundtrack could not resume the player:', errorMessage(e)),
        );
      });
    };
  }, [enabled]);

  // One element per track: the new one fades in while the old one fades out.
  useEffect(() => {
    if (!enabled || trackId === null) return;
    const channel = openChannel(trackId);
    channelRef.current = channel;
    return () => {
      if (channelRef.current === channel) channelRef.current = null;
      void fadeChannel(channel, 0, SOUNDTRACK_FADE_MS).then(() => closeChannel(channel));
    };
  }, [enabled, trackId]);

  // Play and pause with the story.
  useEffect(() => {
    const channel = channelRef.current;
    if (!enabled || !channel) return;
    if (paused) {
      if (channel.fade !== null) {
        cancelAnimationFrame(channel.fade);
        channel.fade = null;
      }
      channel.audio.pause();
      return;
    }
    startChannel(channel);
  }, [enabled, trackId, paused]);
}
