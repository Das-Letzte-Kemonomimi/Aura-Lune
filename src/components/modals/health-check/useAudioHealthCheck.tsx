import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import type { AudioSystemHealth } from '../../../types/diagnostics';
import { fmt } from '../../../utils/fmt';
import { Button, Callout, LoadingBlock } from '../../ui';
import { Check, Copy, RefreshCw } from '../../ui/icons';
import { HealthCheckResults } from './HealthCheckResults';
import { healthReport } from './healthReport';

const COPIED_MS = 2500;

/**
 * Runs the audio health check and returns what it shows, for the dialog and for the step in
 * Settings. The `body` needs a flex column with a gap around it.
 */
export function useAudioHealthCheck(loc: Translations): { body: React.ReactNode; actions: React.ReactNode } {
  const t = loc.healthCheck;
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<AudioSystemHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  // The last results stay on screen while a new run is under way.
  const runChecks = useCallback(async () => {
    setLoading(true);
    try {
      setHealth(await invoke<AudioSystemHealth>('get_audio_system_health'));
      setError(null);
    } catch (e: unknown) {
      setHealth(null);
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runChecks();
  }, [runChecks]);

  const copyReport = async () => {
    if (!health) return;
    try {
      await navigator.clipboard.writeText(healthReport(health, new Date()));
      setCopied(true);
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  };

  return {
    body: (
      <>
        {loading && !health && <LoadingBlock label={t.auditing} />}
        {error && <Callout tone="danger">{fmt(t.testError, error)}</Callout>}
        {health && <HealthCheckResults health={health} loc={loc} />}
      </>
    ),
    actions: (
      <>
        <Button onClick={() => void runChecks()} busy={loading}>
          <RefreshCw /> {t.recheckBtn}
        </Button>
        <Button variant={copied ? 'tinted' : 'secondary'} tone="green" onClick={() => void copyReport()} disabled={!health}>
          {copied ? <Check /> : <Copy />} {t.copyReport}
        </Button>
        <span role="status" className="sr-only">
          {copied && t.copiedReport}
        </span>
      </>
    ),
  };
}
