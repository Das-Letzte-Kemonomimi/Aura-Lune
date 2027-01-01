import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, ExternalLink, Wrench } from '../../../components/ui/icons';
import { Button, Callout, FieldLabel, Spinner, TextArea } from '../../../components/ui';
import type { useProvidersConfig } from '../../../hooks/useProvidersConfig';
import { useStableCallback } from '../../../hooks/useStableCallback';
import type { Translations } from '../../../i18n';
import { resolveSearchCopy } from '../searchCopy';

/** Time (ms) the browser gets to save its cookies after the window comes back. */
const RETURN_CHECK_DELAY_MS = 350;

interface YouTubeAuthFormProps {
  loc: Translations;
  config: Pick<
    ReturnType<typeof useProvidersConfig>,
    'importYouTubeFromBrowser' | 'isSubmittingAuth' | 'openYouTubeBrowserAuth' | 'signInYouTube'
  >;
  /** Importing cookies from a browser cannot run without yt-dlp: says so above the sign-in buttons. */
  needsYtDlp: boolean;
  onManageTools: () => void;
  onSuccess: () => void;
}

export const YouTubeAuthForm: React.FC<YouTubeAuthFormProps> = ({ loc, config, needsYtDlp, onManageTools, onSuccess }) => {
  const { isSubmittingAuth: isSubmitting } = config;
  const copy = resolveSearchCopy(loc);
  const id = useId();
  const [browserOpened, setBrowserOpened] = useState(false);
  const [cookie, setCookie] = useState('');
  const isCheckingRef = useRef(false);

  const importFromBrowser = async (options?: { quietNoSession: boolean }) => {
    if (!(await config.importYouTubeFromBrowser(options))) return;
    setBrowserOpened(false);
    onSuccess();
  };

  const checkSession = useStableCallback(async () => {
    if (document.visibilityState === 'hidden' || isCheckingRef.current || isSubmitting) return;
    isCheckingRef.current = true;
    await importFromBrowser({ quietNoSession: true });
    isCheckingRef.current = false;
  });

  // Auto-complete browser sign-in when returning focus from the browser to Auralune.
  useEffect(() => {
    if (!browserOpened) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onReturn = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void checkSession(), RETURN_CHECK_DELAY_MS);
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [browserOpened, checkSession]);

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      {needsYtDlp && (
        <Callout tone="amber" icon={<AlertCircle size={15} />}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1">{loc.tools.cookieImportNeedsYtdlp}</span>
            <Button variant="secondary" size="sm" onClick={onManageTools}>
              <Wrench />
              {loc.tools.setUp}
            </Button>
          </div>
        </Callout>
      )}
      {browserOpened ? (
        <div className="flex flex-col gap-2.5 rounded-xl border border-accent-cyan/40 bg-accent-cyan/10 p-3">
          <div className="flex items-start gap-2.5">
            <Spinner size="sm" className="mt-0.5 shrink-0 text-accent-cyan" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-fg">{copy.ytWaitingTitle}</p>
              <p className="mt-0.5 text-xs text-fg-muted">{copy.ytWaitingDesc}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={isSubmitting} onClick={() => void config.openYouTubeBrowserAuth()}>
              <ExternalLink />
              {copy.ytReopenBrowserBtn}
            </Button>
            <Button variant="primary" tone="cyan" size="sm" disabled={isSubmitting} onClick={() => void importFromBrowser()}>
              {copy.ytCompleteSignInBtn}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-fg-muted">{copy.ytCookieHelp}</p>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              variant="primary"
              tone="cyan"
              size="sm"
              disabled={isSubmitting}
              onClick={async () => {
                if (await config.openYouTubeBrowserAuth()) setBrowserOpened(true);
              }}
            >
              <ExternalLink />
              {copy.ytBrowserSignInBtn}
            </Button>
            <Button variant="secondary" size="sm" disabled={isSubmitting} onClick={() => void importFromBrowser()}>
              {copy.ytImportBrowserBtn}
            </Button>
          </div>
        </div>
      )}
      <details className="rounded-xl bg-black/25 px-3 py-2.5">
        <summary className="cursor-pointer text-xs font-medium text-fg-secondary">
          {copy.ytManualCookiesSummary}
        </summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (await config.signInYouTube(cookie)) onSuccess();
          }}
          className="mt-2.5 flex flex-col gap-2"
        >
          <FieldLabel htmlFor={`${id}-yt-cookie`}>{copy.ytCookieLabel}</FieldLabel>
          <TextArea
            id={`${id}-yt-cookie`}
            rows={3}
            value={cookie}
            onChange={(e) => setCookie(e.target.value)}
            placeholder={copy.ytCookiePlaceholder}
          />
          <div className="flex justify-end gap-2">
            <Button type="submit" variant="secondary" size="sm" disabled={isSubmitting || !cookie.trim()}>
              {copy.ytConnectBtn}
            </Button>
          </div>
        </form>
      </details>
    </div>
  );
};
