import type React from 'react';
import { useMemo } from 'react';
import type { Translations } from '../../../i18n';
import type { AudioSystemHealth } from '../../../types/diagnostics';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { Callout, Card, IconTile, SettingsGroup } from '../../ui';
import { AlertTriangle, Check, CheckCircle2, ChevronRight, XCircle } from '../../ui/icons';
import { type HealthRow, healthResult } from './healthModel';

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

/** The verdict, the problems with their fixes, what passed and the technical details. */
export function HealthCheckResults({ health, loc }: { health: AudioSystemHealth; loc: Translations }) {
  const t = loc.healthCheck;
  const { problems, passed, details } = useMemo(() => healthResult(health, loc), [health, loc]);
  const isHealthy = problems.length === 0;
  const tone = isHealthy ? 'green' : problems.some((p) => p.severity === 'error') ? 'red' : 'amber';

  return (
    <>
      <div role="status" className="flex items-center gap-4">
        <IconTile size="lg" tone={tone} className="[&_svg]:size-6">
          {isHealthy ? <CheckCircle2 /> : <AlertTriangle />}
        </IconTile>
        <div className="min-w-0">
          <p className="text-lg font-bold text-fg">{isHealthy ? t.verdictOk : fmt(t.verdictProblems, problems.length)}</p>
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
                  <Callout
                    tone={isError ? 'red' : 'amber'}
                    icon={isError ? <XCircle /> : <AlertTriangle />}
                    title={problem.title}
                  >
                    <p className="text-fg-secondary">{problem.fix}</p>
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

      {passed.length > 0 && (
        <SettingsGroup label={t.passed}>
          <dl className="divide-y divide-line">
            {passed.map((row) => (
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
            {details.map((row) => (
              <Row key={row.id} row={row} mono />
            ))}
          </dl>
        </Card>
      </details>
    </>
  );
}
