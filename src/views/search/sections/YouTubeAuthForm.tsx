import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, ExternalLink, Wrench } from '../../../components/ui/icons';
import { Button, Callout, FieldLabel, Spinner, TextArea } from '../../../components/ui';
import type { SearchCopy } from '../searchCopy';

export interface YouTubeAuthFormProps {
  copy: SearchCopy;
  isSubmitting: boolean;
  onSignInYouTube: (cookie: string) => Promise<boolean>;
  onOpenYouTubeBrowserAuth?: () => Promise<boolean>;
  onImportYouTubeBrowserCookies?: (options?: { quietNoSession?: boolean }) => Promise<boolean>;
  onSuccess: () => void;
  /** Shown above the sign-in buttons when browser cookie import cannot run (yt-dlp missing). */
  toolsNotice?: { text: string; actionLabel: string; onAction: () => void };
}

export const YouTubeAuthForm: React.FC<YouTubeAuthFormProps> = ({
  copy,
  isSubmitting,
  onSignInYouTube,
  onOpenYouTubeBrowserAuth,
  onImportYouTubeBrowserCookies,
  onSuccess,
  toolsNotice,
}) => {
  const id = useId();
  const [ytBrowserOpened, setYtBrowserOpened] = useState(false);
  const [ytCookie, setYtCookie] = useState('');
  const focusCheckInFlightRef = useRef(false);

  // Auto-complete browser sign-in when returning focus from the browser to Auralune.
  useEffect(() => {
    if (!ytBrowserOpened || !onImportYouTubeBrowserCookies) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleReturn = () => {
      if (document.visibilityState === 'hidden' || focusCheckInFlightRef.current || isSubmitting) {
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (focusCheckInFlightRef.current) return;
        focusCheckInFlightRef.current = true;
        void onImportYouTubeBrowserCookies({ quietNoSession: true })
          .then((ok) => {
            if (ok) {
              setYtBrowserOpened(false);
              onSuccess();
            }
          })
          .finally(() => {
            focusCheckInFlightRef.current = false;
          });
      }, 350);
    };
    window.addEventListener('focus', handleReturn);
    document.addEventListener('visibilitychange', handleReturn);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('focus', handleReturn);
      document.removeEventListener('visibilitychange', handleReturn);
    };
  }, [ytBrowserOpened, isSubmitting, onImportYouTubeBrowserCookies, onSuccess]);

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      {toolsNotice && (
        <Callout tone="amber" icon={<AlertCircle size={15} />}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1">{toolsNotice.text}</span>
            <Button variant="tinted" tone="cyan" size="sm" onClick={toolsNotice.onAction}>
              <Wrench />
              {toolsNotice.actionLabel}
            </Button>
          </div>
        </Callout>
      )}
      {(onOpenYouTubeBrowserAuth || onImportYouTubeBrowserCookies) && (
        ytBrowserOpened ? (
          <div className="flex flex-col gap-2.5 rounded-xl border border-accent-cyan/40 bg-accent-cyan/10 p-3">
            <div className="flex items-start gap-2.5">
              <Spinner size="sm" className="mt-0.5 shrink-0 text-accent-cyan" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-fg">{copy.ytWaitingTitle}</p>
                <p className="mt-0.5 text-xs text-fg-muted">{copy.ytWaitingDesc}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onOpenYouTubeBrowserAuth && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => void onOpenYouTubeBrowserAuth()}
                >
                  <ExternalLink />
                  {copy.ytReopenBrowserBtn}
                </Button>
              )}
              {onImportYouTubeBrowserCookies && (
                <Button
                  type="button"
                  variant="primary"
                  tone="cyan"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={async () => {
                    const ok = await onImportYouTubeBrowserCookies();
                    if (ok) {
                      setYtBrowserOpened(false);
                      onSuccess();
                    }
                  }}
                >
                  {copy.ytCompleteSignInBtn}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-fg-muted">{copy.ytCookieHelp}</p>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {onOpenYouTubeBrowserAuth && (
                <Button
                  type="button"
                  variant="primary"
                  tone="cyan"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={async () => {
                    const ok = await onOpenYouTubeBrowserAuth();
                    if (ok) {
                      setYtBrowserOpened(true);
                    }
                  }}
                >
                  <ExternalLink />
                  {copy.ytBrowserSignInBtn}
                </Button>
              )}
              {onImportYouTubeBrowserCookies && (
                <Button
                  type="button"
                  variant="tinted"
                  tone="cyan"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={async () => {
                    const ok = await onImportYouTubeBrowserCookies();
                    if (ok) {
                      setYtBrowserOpened(false);
                      onSuccess();
                    }
                  }}
                >
                  {copy.ytImportBrowserBtn}
                </Button>
              )}
            </div>
          </div>
        )
      )}
      <details className="rounded-xl border border-line bg-black/25 px-3 py-2.5">
        <summary className="cursor-pointer text-xs font-medium text-fg-secondary">
          {copy.ytManualCookiesSummary}
        </summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await onSignInYouTube(ytCookie);
            if (ok) {
              setYtCookie('');
              onSuccess();
            }
          }}
          className="mt-2.5 flex flex-col gap-2"
        >
          <FieldLabel htmlFor={`${id}-yt-cookie`}>{copy.ytCookieLabel}</FieldLabel>
          <TextArea
            id={`${id}-yt-cookie`}
            rows={3}
            value={ytCookie}
            onChange={(e) => setYtCookie(e.target.value)}
            placeholder={copy.ytCookiePlaceholder}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="submit"
              variant="tinted"
              tone="cyan"
              size="sm"
              disabled={isSubmitting || !ytCookie.trim()}
            >
              {copy.ytConnectBtn}
            </Button>
          </div>
        </form>
      </details>
    </div>
  );
};
