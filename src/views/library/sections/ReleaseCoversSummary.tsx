import { Check, ImageDown, X } from '../../../components/ui/icons';
import { Card, IconButton } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { ReleaseCoverSummary } from '../../../types/library';
import { fmt } from '../../../utils/fmt';

export interface ReleaseCoversSummaryProps {
  summary: ReleaseCoverSummary;
  onDismiss: () => void;
  loc: Translations;
}

/** What the update of YouTube covers did: the covers changed, then every other count that is not zero. */
export function ReleaseCoversSummary({ summary, onDismiss, loc }: ReleaseCoversSummaryProps) {
  const t = loc.library.releaseCovers;
  const others: Array<[string, number]> = [
    [t.unchanged, summary.unchanged],
    [t.notFound, summary.not_found],
    [t.failed, summary.failed],
    [t.unanswered, summary.unanswered],
  ];
  const lines = others.filter(([, count]) => count > 0);
  const isComplete = !summary.cancelled && summary.failed + summary.unanswered === 0;
  return (
    <Card highlight="cyan" role="status">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-ui font-semibold">
          {isComplete ? <Check size={14} className="text-accent-green" /> : <ImageDown size={14} />}
          {summary.cancelled && `${t.cancelled}. `}
          {fmt(t.updated, String(summary.updated))}
        </p>
        <IconButton size="sm" label={loc.common.close} onClick={onDismiss}>
          <X />
        </IconButton>
      </div>
      {lines.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-ui">
          {lines.map(([text, count]) => (
            <li key={text}>{fmt(text, String(count))}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}
