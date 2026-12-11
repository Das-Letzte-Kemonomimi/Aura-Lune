/**
 * Practice mode: repeats the A-B loop while the tempo steps from a start value to a target, with a
 * count-in and a metronome on the beats of the song.
 *
 * It sits on top of the existing pieces: `usePlaybackController` runs the loop and reports each
 * restart through `loopRestartRef`, tempo goes through the DSP engine, and the beats come from the
 * chord analysis. The DSP settings it changes are put back when practice ends, and are never saved.
 * Settings the user changes meanwhile are theirs: they stay.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { livePlayback } from '../state/livePlayback';
import { usePersistedState } from './usePersistedState';
import { Metronome } from '../utils/metronomeAudio';
import {
  DEFAULT_PRACTICE_SETTINGS,
  dspSettingsOf,
  dueClicks,
  parsePracticeSettings,
  planCountIn,
  syntheticBeats,
  tempoPercentForPass,
  withoutPractice,
  type DspSettings,
  type PracticeDsp,
  type PracticeSettings,
} from '../utils/practiceMode';
import type { BeatPoint, TrackChordsData } from '../types/analysis';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';

export type PracticePhase = 'idle' | 'preparing' | 'countIn' | 'running';

export interface PracticeSession {
  phase: PracticePhase;
  /** Loop pass being played, from 1. */
  pass: number;
  tempoPercent: number;
  /** Tempo of the song in BPM, or `null` when none was found (no clicks then). */
  bpm: number | null;
}

const IDLE: PracticeSession = { phase: 'idle', pass: 0, tempoPercent: 100, bpm: null };

/** How far ahead clicks are handed to the audio clock. Longer than one status frame (50 ms). */
const METRONOME_LOOKAHEAD_MS = 150;
/** The position going back this far means the playhead jumped: schedule from there again. */
const JUMP_BACK_MS = 200;

/** Everything belonging to one practice run. Replacing or clearing it cancels pending work. */
interface Run {
  /** Set once the DSP settings were changed, so they have to be put back. */
  dsp: PracticeDsp | null;
  rateRatio: number;
  bpm: number | null;
  beats: BeatPoint[];
  countInTimer: ReturnType<typeof setTimeout> | null;
  scheduledUntilMs: number | null;
  lastPositionMs: number;
}

export interface UsePracticeModeOptions {
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  loopPointA: number | null;
  loopPointB: number | null;
  /** Filled by this hook; the A-B loop calls it each time it reaches point B. */
  loopRestartRef: React.RefObject<((loopStartMs: number) => boolean) | null>;
  /**
   * Filled by this hook while its DSP settings are applied: turns the settings playing into the
   * user's own, which are the ones that may be saved.
   */
  ownDspRef: React.RefObject<((playing: DspSettings) => DspSettings) | null>;
  handleSeekCommit: (positionMs: number, fade?: boolean) => Promise<void>;
  trackId: number | null;
  trackUri: string | null;
  /** BPM known from the library, used when the analysis finds none. */
  trackBpm: number | null;
  showMessage: (message: string, isError?: boolean) => void;
  loc: Translations;
}

async function loadBeats(trackId: number | null, path: string | null) {
  try {
    const cached = trackId ? await invoke<TrackChordsData | null>('get_cached_chords', { trackId }) : null;
    const data = cached ?? (path ? await invoke<TrackChordsData>('detect_track_chords', { path, trackId }) : null);
    if (data && data.bpm > 0) return { bpm: data.bpm, beats: data.beat_grid };
  } catch (e: unknown) {
    console.warn('Beat analysis failed:', errorMessage(e));
  }
  return { bpm: null, beats: [] as BeatPoint[] };
}

export function usePracticeMode(options: UsePracticeModeOptions) {
  const { status, loopPointA, loopPointB, loopRestartRef, ownDspRef } = options;
  const [settings, setSettings] = usePersistedState<PracticeSettings>(
    'auralune_practice_settings',
    DEFAULT_PRACTICE_SETTINGS,
    { parse: parsePracticeSettings, serialize: JSON.stringify },
  );
  const [session, setSession] = useState<PracticeSession>(IDLE);

  // Timers and the status handler outlive renders: they read the latest values through refs.
  const optionsRef = useRef(options);
  const settingsRef = useRef(settings);
  useEffect(() => {
    optionsRef.current = options;
    settingsRef.current = settings;
  });
  const sessionRef = useRef(session);
  const runRef = useRef<Run | null>(null);
  const metronomeRef = useRef<Metronome | null>(null);
  const metronome = useCallback(() => (metronomeRef.current ??= new Metronome()), []);

  const update = useCallback((next: Partial<PracticeSession>) => {
    sessionRef.current = { ...sessionRef.current, ...next };
    setSession(sessionRef.current);
  }, []);

  const report = useCallback((e: unknown) => {
    const { showMessage, loc } = optionsRef.current;
    showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
  }, []);

  const applyDsp = useCallback(async (dsp: DspSettings) => {
    const next = await invoke<PlaybackStatus>('set_dsp_params', { ...dsp });
    if (next) optionsRef.current.setStatus(next);
  }, []);

  const stop = useCallback(() => {
    const run = runRef.current;
    if (!run) return;
    runRef.current = null;
    ownDspRef.current = null;
    if (run.countInTimer) clearTimeout(run.countInTimer);
    metronomeRef.current?.cancel();
    update(IDLE);
    if (!run.dsp) return;
    applyDsp(withoutPractice(dspSettingsOf(optionsRef.current.status), run.dsp)).catch(report);
  }, [applyDsp, ownDspRef, report, update]);

  /** Ends a count-in: starts playback and hands over to the metronome. */
  const resume = useCallback(
    async (run: Run) => {
      if (runRef.current !== run) return;
      run.countInTimer = null;
      run.scheduledUntilMs = null;
      update({ phase: 'running' });
      await invoke('play');
    },
    [update],
  );

  /** Jumps to point A and starts playing, after the count-in if one is set. */
  const playFromLoopStart = useCallback(
    async (run: Run, loopStartMs: number, countIn: boolean) => {
      const { countInBars } = settingsRef.current;
      const speed = (sessionRef.current.tempoPercent / 100) * run.rateRatio;
      const plan = countIn ? planCountIn(run.beats, run.bpm ?? 0, speed, countInBars, loopStartMs) : null;
      if (!plan || plan.clicks.length === 0) {
        await optionsRef.current.handleSeekCommit(loopStartMs, false);
        await resume(run);
        return;
      }
      update({ phase: 'countIn' });
      await invoke('pause');
      await optionsRef.current.handleSeekCommit(loopStartMs, false);
      if (runRef.current !== run) return;
      for (const click of plan.clicks) metronome().click(click.delayMs, click.accent);
      run.countInTimer = setTimeout(() => {
        resume(run).catch(report);
      }, plan.resumeAfterMs);
    },
    [metronome, report, resume, update],
  );

  const start = useCallback(async () => {
    if (runRef.current) return;
    const { status: current, loopPointA: a, loopPointB: b, showMessage, loc } = optionsRef.current;
    if (a === null || b === null || b <= a) {
      showMessage(loc.practice.needLoop, true);
      return;
    }
    const before = dspSettingsOf(current);
    // Bypass keeps the sliders' values without applying them: don't switch them on by surprise.
    const bypassed = before.engine === 'Bypass';
    const run: Run = {
      dsp: null,
      rateRatio: bypassed ? 1 : before.rateRatio,
      bpm: null,
      beats: [],
      countInTimer: null,
      scheduledUntilMs: null,
      lastPositionMs: 0,
    };
    runRef.current = run;
    const { metronome: clicks, countInBars } = settingsRef.current;
    const tempoPercent = tempoPercentForPass(settingsRef.current, 1);
    update({ phase: 'preparing', pass: 1, tempoPercent, bpm: null });

    try {
      const { trackId, trackUri, trackBpm } = optionsRef.current;
      const analysed = loadBeats(trackId, trackUri).then((analysis) => {
        if (runRef.current !== run) return;
        run.bpm = analysis.bpm ?? trackBpm;
        run.beats = analysis.beats.length > 0 ? analysis.beats : syntheticBeats(run.bpm ?? 0, a, b);
        update({ bpm: run.bpm });
      });
      // Only wait when something will click. The beats still load for a metronome switched on later.
      if (clicks || countInBars > 0) {
        await analysed;
        if (runRef.current !== run) return;
      }
      const applied: DspSettings = {
        engine: bypassed ? 'RubberBand' : before.engine,
        pitchSemitones: bypassed ? 0 : before.pitchSemitones,
        tempoRatio: tempoPercent / 100,
        rateRatio: run.rateRatio,
      };
      const dsp: PracticeDsp = { before, applied, previousTempoRatio: applied.tempoRatio };
      run.dsp = dsp;
      ownDspRef.current = (playing) => withoutPractice(playing, dsp);
      await applyDsp(applied);
      if (runRef.current !== run) return;
      // A stopped pipeline cannot seek: start it first.
      if (current.state === 'Stopped') await invoke('play');
      await playFromLoopStart(run, a, true);
    } catch (e: unknown) {
      report(e);
      stop();
    }
  }, [applyDsp, ownDspRef, playFromLoopStart, report, stop, update]);

  // The A-B loop reached point B: next pass, one tempo step further.
  const handleLoopRestart = useCallback(
    (loopStartMs: number) => {
      const run = runRef.current;
      if (!run || sessionRef.current.phase !== 'running') return false;
      const pass = sessionRef.current.pass + 1;
      const tempoPercent = tempoPercentForPass(settingsRef.current, pass);
      if (tempoPercent !== sessionRef.current.tempoPercent) {
        const tempoRatio = tempoPercent / 100;
        if (run.dsp) {
          run.dsp.previousTempoRatio = run.dsp.applied.tempoRatio;
          run.dsp.applied = { ...run.dsp.applied, tempoRatio };
        }
        invoke('set_tempo', { tempoRatio }).catch(report);
      }
      update({ pass, tempoPercent });
      run.scheduledUntilMs = null;
      metronomeRef.current?.cancel();

      const { countInEveryPass, countInBars } = settingsRef.current;
      if (!countInEveryPass || countInBars === 0 || !run.bpm) return false;
      playFromLoopStart(run, loopStartMs, true).catch(report);
      return true;
    },
    [playFromLoopStart, report, update],
  );

  useEffect(() => {
    loopRestartRef.current = handleLoopRestart;
    return () => {
      loopRestartRef.current = null;
    };
  }, [handleLoopRestart, loopRestartRef]);

  // Metronome: schedules the beats just ahead of the playhead on every live frame.
  useEffect(() => {
    if (session.phase !== 'running') return;
    return livePlayback.subscribe(() => {
      const run = runRef.current;
      const { status: current, loopPointA: a, loopPointB: b } = optionsRef.current;
      if (!run || !settingsRef.current.metronome || current.state !== 'Playing' || a === null || b === null) return;
      const { positionMs } = livePlayback.getSnapshot();
      if (positionMs < run.lastPositionMs - JUMP_BACK_MS) run.scheduledUntilMs = null;
      run.lastPositionMs = positionMs;
      const clicks = dueClicks(run.beats, {
        positionMs,
        speed: (sessionRef.current.tempoPercent / 100) * run.rateRatio,
        lookaheadMs: METRONOME_LOOKAHEAD_MS,
        loopStartMs: a,
        loopEndMs: b,
        scheduledUntilMs: run.scheduledUntilMs,
      });
      for (const click of clicks) {
        metronome().click(click.delayMs, click.accent);
        run.scheduledUntilMs = click.beatMs;
      }
    });
  }, [metronome, session.phase]);

  // Without a loop there is nothing to practise (cleared by hand, or the track changed).
  const hasLoop = loopPointA !== null && loopPointB !== null && loopPointB > loopPointA;
  useEffect(() => {
    if (!hasLoop) stop();
  }, [hasLoop, stop]);

  const previousStateRef = useRef(status.state);
  useEffect(() => {
    const previous = previousStateRef.current;
    previousStateRef.current = status.state;
    const run = runRef.current;
    if (!run || previous === status.state) return;
    if (status.state === 'Stopped') {
      stop();
    } else if (status.state === 'Paused' && sessionRef.current.phase === 'running') {
      metronomeRef.current?.cancel();
      run.scheduledUntilMs = null;
    } else if (status.state === 'Playing' && previous === 'Paused' && run.countInTimer) {
      // Play pressed during the count-in: the user does not want to wait for it.
      clearTimeout(run.countInTimer);
      metronomeRef.current?.cancel();
      resume(run).catch(report);
    }
  }, [status.state, stop, resume, report]);

  // Switching processing off by hand ends practice; the user's Bypass stays.
  useEffect(() => {
    const { phase } = sessionRef.current;
    if (status.engine === 'Bypass' && (phase === 'countIn' || phase === 'running')) stop();
  }, [status.engine, stop]);

  useEffect(
    () => () => {
      if (runRef.current?.countInTimer) clearTimeout(runRef.current.countInTimer);
      runRef.current = null;
      ownDspRef.current = null;
      metronomeRef.current?.close();
      metronomeRef.current = null;
    },
    [ownDspRef],
  );

  return { session, settings, setSettings, start, stop, isActive: session.phase !== 'idle' };
}

export type PracticeMode = ReturnType<typeof usePracticeMode>;
