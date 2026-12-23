import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Activity, AlertTriangle, Check, CheckCircle2, ChevronRight, Copy, RefreshCw, XCircle } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import { type Language, getTranslations } from '../../i18n';
import type { AudioSystemHealth } from '../../types/diagnostics';
import { fmt } from '../../utils/fmt';
import { cn } from '../../utils/cn';
import {
  Button,
  Callout,
  Card,
  IconTile,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  SettingsGroup,
  Spinner,
} from '../ui';
import { type HealthRow, healthResult } from './health-check/healthModel';
import { healthReport } from './health-check/healthReport';

const COPIED_MS = 2500;

interface AudioHealthCheckModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang?: Language;
}

/** Label and value in two columns that stack when the dialog is narrow. */
const Row: React.FC<{ row: HealthRow; icon?: React.ReactNode; mono?: boolean }> = ({ row, icon, mono }) => (
  <div className="flex items-start gap-3 px-4 py-2.5 text-ui">
    {icon}
    <div className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 @md:grid-cols-[--spacing(44)_1fr]">
      <dt className="text-fg-secondary">{row.label}</dt>
      <dd className={cn('min-w-0 wrap-break-word text-fg', mono && 'font-mono text-xs')}>{row.value}</dd>
    </div>
  </div>
);

export const AudioHealthCheckModal: React.FC<AudioHealthCheckModalProps> = ({
  isOpen,
  onClose,
  currentLang = 'en',
}) => {
  const loc = getTranslations(currentLang);
  const t = loc.healthCheck;
  const titleId = useId();
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<AudioSystemHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
    },
    [],
  );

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
    if (isOpen) void runChecks();
  }, [isOpen, runChecks]);

  const result = useMemo(() => health && healthResult(health, loc), [health, loc]);

  if (!isOpen) return null;

  const copyReport = async () => {
    if (!health) return;
    try {
      await navigator.clipboard.writeText(healthReport(health, new Date()));
      setCopied(true);
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), COPIED_MS);
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  };

  const problems = result?.problems ?? [];
  const isHealthy = problems.length === 0;
  const tone = isHealthy ? 'green' : problems.some((p) => p.severity === 'error') ? 'red' : 'amber';

  return (
    <ModalShell onClose={onClose} layer="system" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.title}
        subtitle={t.subtitle}
        icon={<Activity size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="@container flex flex-col gap-5">
        {loading && !result && (
          <div role="status" className="flex flex-col items-center justify-center gap-3 p-10 text-ui text-fg-muted">
            <Spinner size="lg" />
            {t.auditing}
          </div>
        )}

        {error && <Callout tone="danger">{fmt(t.testError, error)}</Callout>}

        {result && (
          <>
            <div role="status" className="flex items-center gap-4">
              <IconTile size="lg" tone={tone} className="[&_svg]:size-6">
                {isHealthy ? <CheckCircle2 /> : <AlertTriangle />}
              </IconTile>
              <div className="min-w-0">
                <p className="text-lg font-bold text-fg">
                  {isHealthy ? t.verdictOk : fmt(t.verdictProblems, problems.length)}
                </p>
                <p className="text-ui text-fg-secondary">{isHealthy ? t.verdictOkHint : t.verdictProblemsHint}</p>
              </div>
            </div>

            {!isHealthy && (
              <section aria-label={t.needsAttention}>
                <ul className="flex flex-col gap-2">
                  {problems.map((problem) => {
                    const isError = problem.severity === 'error';
                    return (
                      <li key={problem.id}>
                        <Callout tone={isError ? 'red' : 'amber'} icon={isError ? <XCircle size={18} /> : <AlertTriangle size={18} />}>
                          <p className="font-bold">{problem.title}</p>
                          <p className="mt-1 text-fg-secondary">{problem.fix}</p>
                          {problem.reason && (
                            <p className="mt-1.5 font-mono text-xs wrap-break-word text-fg-secondary">{problem.reason}</p>
                          )}
                        </Callout>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {result.passed.length > 0 && (
              <SettingsGroup label={t.passed}>
                <dl className="divide-y divide-line">
                  {result.passed.map((row) => (
                    <Row key={row.id} row={row} icon={<Check size={16} className="mt-0.5 shrink-0 text-accent-green" />} />
                  ))}
                </dl>
              </SettingsGroup>
            )}

            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-1 text-ui font-semibold text-fg-secondary hover:text-fg">
                <ChevronRight size={16} className="group-open:rotate-90 motion-safe:transition-transform" />
                {t.details}
              </summary>
              <Card variant="inset" padding="none" className="mt-2">
                <dl className="divide-y divide-line">
                  {result.details.map((row) => (
                    <Row key={row.id} row={row} mono />
                  ))}
                </dl>
              </Card>
            </details>
          </>
        )}
      </ModalBody>

      <ModalFooter className="justify-between">
        <Button onClick={() => void runChecks()} disabled={loading}>
          <RefreshCw className={cn(loading && 'motion-safe:animate-spin')} />
          {t.recheckBtn}
        </Button>
        <Button
          variant={copied ? 'tinted' : 'secondary'}
          tone="green"
          onClick={() => void copyReport()}
          disabled={!health}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? t.copiedReport : t.copyReport}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
