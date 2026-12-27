import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { Callout } from '../../ui';

interface StemLimitNoticeProps {
  trackId: number | null | undefined;
  projectId?: number;
  /** Whether the stems exist: a track of unknown length can only be judged by its finished stems. */
  separated: boolean;
  className?: string;
  t: Translations;
}

/** Says where the stems of a long track stop; nothing when they cover all of it. */
export function StemLimitNotice({ trackId, projectId, separated, className, t }: StemLimitNoticeProps) {
  const [limitMs, setLimitMs] = useState<number | null>(null);

  useEffect(() => {
    setLimitMs(null);
    if (!trackId) return;
    let active = true;
    invoke<number | null>('get_stem_limit', { trackId, projectId: projectId ?? null })
      .then((limit) => {
        if (active) setLimitMs(limit ?? null);
      })
      .catch((err: unknown) => {
        console.warn('Failed to check how much of the track its stems cover:', errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [trackId, projectId, separated]);

  if (!limitMs) return null;
  return (
    <Callout tone="amber" className={className}>
      {fmt(t.stems.limitNotice, String(Math.round(limitMs / 60_000)))}
    </Callout>
  );
}
