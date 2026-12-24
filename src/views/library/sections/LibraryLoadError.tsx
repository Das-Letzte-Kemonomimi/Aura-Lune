import { useState } from 'react';
import { Button, EmptyState } from '../../../components/ui';
import { AlertTriangle, RotateCcw } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';

/** Stands in for the track list when it could not be read, so a failed read never looks like an empty library. */
export function LibraryLoadError({ loc, message, onRetry }: { loc: Translations; message: string; onRetry: () => Promise<void> }) {
  const [isRetrying, setIsRetrying] = useState(false);
  const retry = async () => {
    setIsRetrying(true);
    await onRetry();
    setIsRetrying(false);
  };
  return (
    <div role="alert">
      <EmptyState
        icon={<AlertTriangle size={28} />}
        title={loc.library.loadError}
        description={message}
        action={
          <Button disabled={isRetrying} onClick={() => void retry()}>
            <RotateCcw /> {loc.library.retryLoad}
          </Button>
        }
      />
    </div>
  );
}
