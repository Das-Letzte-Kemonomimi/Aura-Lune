import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { AudioFileReport } from '../types/audioReport';

interface Request {
  path: string | null;
  /** Grows with every press of "measure again", which also skips the cached report. */
  attempt: number;
}

interface Answer {
  request: Request;
  report: AudioFileReport | null;
  error: string | null;
}

/**
 * The measurements of the file at `path`, or of nothing while it is `null`. Starts over when the
 * path changes; the backend then stops working on the old file.
 */
export function useAudioFileReport(path: string | null) {
  const [request, setRequest] = useState<Request>({ path, attempt: 0 });
  const [answer, setAnswer] = useState<Answer | null>(null);
  if (request.path !== path) setRequest({ path, attempt: 0 });

  useEffect(() => {
    if (request.path === null) return;
    let isCurrent = true;
    const settle = (report: AudioFileReport | null, error: string | null) => {
      if (isCurrent) setAnswer({ request, report, error });
    };
    invoke<AudioFileReport | null>('analyze_audio_file', {
      path: request.path,
      forceRecompute: request.attempt > 0,
    }).then(
      (report) => {
        // No report: another track was asked for meanwhile, and that request has its own answer.
        if (report) settle(report, null);
      },
      (e: unknown) => settle(null, errorMessage(e)),
    );
    return () => {
      isCurrent = false;
    };
  }, [request]);

  const measureAgain = useCallback(() => {
    setRequest((current) => ({ ...current, attempt: current.attempt + 1 }));
  }, []);

  // An answer to an older request says nothing about this one.
  const current = answer?.request === request ? answer : null;
  return {
    report: current?.report ?? null,
    error: current?.error ?? null,
    loading: request.path !== null && current === null,
    measureAgain,
  };
}
