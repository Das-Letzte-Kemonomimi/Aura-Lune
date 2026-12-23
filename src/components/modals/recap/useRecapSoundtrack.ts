import { useEffect, useRef, type RefObject } from 'react';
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

/** One track of the soundtrack: its element and, when Web Audio is available, its gain and source. */
interface Channel {
  audio: HTMLAudioElement;
  gain: GainNode | null;
  source: MediaElementAudioSourceNode | null;
  fade: number | null;
}

function setChannelVolume(channel: Channel, volume: number) {
  if (channel.gain) channel.gain.gain.value = volume;
  else channel.audio.volume = volume;
}

function channelVolume(channel: Channel): number {
  return channel.gain ? channel.gain.gain.value : channel.audio.volume;
}

/** Ramps a channel to `target` over `ms`; a new fade on the same channel replaces the running one. */
function fadeChannel(channel: Channel, target: number, ms: number): Promise<void> {
  if (channel.fade !== null) cancelAnimationFrame(channel.fade);
  const from = channelVolume(channel);
  const startedAt = performance.now();
  return new Promise((resolve) => {
    const step = (now: number) => {
      const t = ms <= 0 ? 1 : Math.min(1, (now - startedAt) / ms);
      setChannelVolume(channel, from + (target - from) * t);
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

/**
 * A new element for `trackId`, muted, seeking to the chorus once it knows its length. With a live
 * Web Audio graph it is loaded with CORS (a cross-origin element without it would feed the
 * analyser silence) and routed through a gain into the analyser.
 */
function openChannel(trackId: number, graph: { ctx: AudioContext; analyser: AnalyserNode } | null): Channel {
  const audio = new Audio();
  audio.preload = 'auto';
  const channel: Channel = { audio, gain: null, source: null, fade: null };
  if (graph && graph.ctx.state !== 'closed') {
    try {
      audio.crossOrigin = 'anonymous';
      channel.source = graph.ctx.createMediaElementSource(audio);
      channel.gain = graph.ctx.createGain();
      channel.source.connect(channel.gain).connect(graph.analyser);
    } catch (e: unknown) {
      console.warn('Recap soundtrack runs without the level meter:', errorMessage(e));
      return openChannel(trackId, null);
    }
  }
  setChannelVolume(channel, 0);
  audio.addEventListener('loadedmetadata', () => (audio.currentTime = soundtrackStartSec(audio.duration)), {
    once: true,
  });
  audio.src = soundtrackUrl(trackId);
  return channel;
}

function closeChannel(channel: Channel) {
  if (channel.fade !== null) cancelAnimationFrame(channel.fade);
  channel.fade = null;
  channel.audio.pause();
  channel.audio.removeAttribute('src');
  channel.audio.load();
  channel.source?.disconnect();
  channel.gain?.disconnect();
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
  /** Receives `--level` (0..1, the soundtrack's loudness) for the audio-reactive backdrop. */
  levelTarget: RefObject<HTMLElement | null>;
}

/**
 * The optional Recap soundtrack. It plays top tracks through a WebView `<audio>` element fed by the
 * media protocol, so the engine's queue, MPRIS and play counts are never touched. While it is on,
 * the main player is paused, and it resumes on close only if it was playing before.
 */
export function useRecapSoundtrack({ enabled, trackId, paused, levelTarget }: RecapSoundtrackOptions) {
  const contextRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode } | null>(null);
  const channelRef = useRef<Channel | null>(null);
  const pausedRef = useRef(paused);
  const pendingClosersRef = useRef<Array<{ timer: number; ctx: AudioContext }>>([]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  // Closing or resuming an AudioContext rejects only when it is already closed: nothing to do then.
  useEffect(() => {
    return () => {
      for (const entry of pendingClosersRef.current) {
        window.clearTimeout(entry.timer);
        void entry.ctx.close().catch(() => {});
      }
      pendingClosersRef.current = [];
    };
  }, []);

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

  // Web Audio for the level meter; without it (tests, old engines) the music still plays.
  useEffect(() => {
    if (!enabled || typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.connect(ctx.destination);
    contextRef.current = { ctx, analyser };
    void ctx.resume().catch(() => {});

    const samples = new Uint8Array(analyser.fftSize);
    let level = 0;
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      if (document.hidden) return;
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        const v = (sample - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / samples.length);
      // Fast attack, slow release, so the backdrop thumps with the beat instead of flickering.
      const target = Math.min(1, rms * 3);
      level = target > level ? target : level * 0.9 + target * 0.1;
      levelTarget.current?.style.setProperty('--level', level.toFixed(3));
    };
    frame = requestAnimationFrame(tick);
    const target = levelTarget.current;
    return () => {
      cancelAnimationFrame(frame);
      target?.style.setProperty('--level', '0');
      contextRef.current = null;
      // Let the last fade-out finish before the graph goes away.
      const entry = {
        ctx,
        timer: window.setTimeout(() => {
          pendingClosersRef.current = pendingClosersRef.current.filter((item) => item !== entry);
          void ctx.close().catch(() => {});
        }, SOUNDTRACK_FADE_MS + 100),
      };
      pendingClosersRef.current.push(entry);
    };
  }, [enabled, levelTarget]);

  // One element per track: the new one fades in while the old one fades out.
  useEffect(() => {
    if (!enabled || trackId === null) return;
    let current = openChannel(trackId, contextRef.current);
    channelRef.current = current;

    // A CORS load the WebView refuses (an older WebKitGTK, an unregistered scheme) fails outright;
    // a plain element still plays the music, only without the level meter.
    const retryPlain = () => {
      if (!current.audio.crossOrigin || channelRef.current !== current) return;
      console.warn('Recap soundtrack plays without the level meter: the track could not load with CORS');
      closeChannel(current);
      current = openChannel(trackId, null);
      channelRef.current = current;
      if (!pausedRef.current) startChannel(current);
    };
    current.audio.addEventListener('error', retryPlain, { once: true });

    return () => {
      current.audio.removeEventListener('error', retryPlain);
      if (channelRef.current === current) channelRef.current = null;
      const channel = current;
      void fadeChannel(channel, 0, SOUNDTRACK_FADE_MS).then(() => closeChannel(channel));
    };
  }, [enabled, trackId]);

  // Play and pause with the story.
  useEffect(() => {
    const channel = channelRef.current;
    if (!enabled || !channel) return;
    if (paused) {
      channel.audio.pause();
      return;
    }
    startChannel(channel);
  }, [enabled, trackId, paused]);
}
