import React, { useId, useState } from 'react';
import {
  AlertCircle,
  Check,
  Globe,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Users,
} from '../../../components/ui/icons';
import {
  Badge,
  Button,
  Callout,
  Card,
} from '../../../components/ui';
import { ToggleSwitch } from '../../../components';
import type { ProviderCacheStats, ProviderStatus } from '../../../types/integrations';
import type { ExternalToolsStatus, ToolSource } from '../../../types/tools';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { resolveSearchCopy } from '../searchCopy';
import { YouTubeAuthForm } from './YouTubeAuthForm';
import { SelfHostedAuthForm } from './SelfHostedAuthForm';
import { StreamCacheCard } from './StreamCacheCard';

export interface ProvidersPanelProps {
  loc: Translations;
  providers: ProviderStatus[];
  activeProvider: ProviderStatus | null;
  cacheStats?: ProviderCacheStats | null;
  toolsStatus?: ExternalToolsStatus | null;
  isSubmitting: boolean;
  isUpdatingYtdlp?: boolean;
  authError: string | null;
  onClearError: () => void;
  onToggleProviderEnabled: (providerId: string, enabled: boolean) => Promise<unknown>;
  onSignInYouTube: (cookie: string) => Promise<boolean>;
  onOpenYouTubeBrowserAuth?: () => Promise<boolean>;
  onImportYouTubeBrowserCookies?: (options?: { quietNoSession?: boolean }) => Promise<boolean>;
  onConfigureNavidrome: (serverUrl: string, username: string, password: string) => Promise<boolean>;
  onConfigureJellyfin?: (serverUrl: string, username: string, password: string) => Promise<boolean>;
  onSignOutProvider: (providerId: string) => Promise<boolean>;
  onSwitchToGuestMode: () => Promise<void>;
  onUpdateCacheSettings?: (cacheEnabled: boolean, maxCacheMb: number) => Promise<unknown>;
  onClearStreamCache?: () => Promise<void>;
  onUpdateYtdlp?: () => Promise<unknown>;
  onResetYtdlp?: () => Promise<unknown>;
}

type SelfHostedId = 'navidrome' | 'jellyfin';

function isSelfHostedId(id: string): id is SelfHostedId {
  return id === 'navidrome' || id === 'jellyfin';
}

function formatYtDlpSource(
  source: ToolSource,
  copy: ReturnType<typeof resolveSearchCopy>,
): string {
  switch (source) {
    case 'managed':
      return copy.ytdlpSourceManaged;
    case 'system':
      return copy.ytdlpSourceSystem;
    case 'missing':
      return copy.ytdlpSourceMissing;
  }
}

/** Shared body used by both the `Settings → Providers` tab and the quick-setup modal. */
export const ProvidersPanel: React.FC<ProvidersPanelProps> = ({
  loc,
  providers,
  activeProvider,
  cacheStats,
  toolsStatus,
  isSubmitting,
  isUpdatingYtdlp = false,
  authError,
  onClearError,
  onToggleProviderEnabled,
  onSignInYouTube,
  onOpenYouTubeBrowserAuth,
  onImportYouTubeBrowserCookies,
  onConfigureNavidrome,
  onConfigureJellyfin,
  onSignOutProvider,
  onSwitchToGuestMode,
  onUpdateCacheSettings,
  onClearStreamCache,
  onUpdateYtdlp,
  onResetYtdlp,
}) => {
  const copy = resolveSearchCopy(loc);
  const id = useId();
  const [expandedAuth, setExpandedAuth] = useState<'youtube' | SelfHostedId | null>(null);

  const isGuestInUse =
    Boolean(activeProvider?.is_enabled) &&
    activeProvider?.id === 'youtube' &&
    activeProvider.auth_status.kind === 'guest';

  const toggleForm = (providerId: 'youtube' | SelfHostedId) => {
    onClearError();
    setExpandedAuth((cur) => (cur === providerId ? null : providerId));
  };

  const handleToggleEnabled = async (provider: ProviderStatus, next: boolean) => {
    onClearError();
    await onToggleProviderEnabled(provider.id, next);
    if (next && isSelfHostedId(provider.id) && provider.auth_status.kind === 'signed_out') {
      setExpandedAuth(provider.id);
    } else if (!next && expandedAuth === provider.id) {
      setExpandedAuth(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {authError && (
        <Callout tone="red" icon={<AlertCircle size={16} />}>
          {authError}
        </Callout>
      )}

      {/* Streaming services */}
      <div className="flex flex-col gap-2.5">
        <span className="label-caps px-1 text-fg-muted">{copy.streamingServicesLabel}</span>

        {providers.map((provider) => {
          const isSignedIn = provider.auth_status.kind === 'signed_in';
          const isGuest = provider.auth_status.kind === 'guest';
          const isFormOpen = expandedAuth === provider.id;

          return (
            <Card
              key={provider.id}
              padding="md"
              className={cn(
                'flex flex-col gap-3 rounded-2xl transition-opacity',
                provider.is_enabled ? 'border-accent-purple/45' : 'opacity-75',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-black/35 text-fg">
                    {isSelfHostedId(provider.id) ? <HardDrive size={18} /> : <Globe size={18} />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-fg">{provider.display_name}</span>
                      {provider.is_default && (
                        <Badge tone="cyan" size="sm">{copy.defaultFreeBadge}</Badge>
                      )}
                      {isSelfHostedId(provider.id) && (
                        <Badge tone="purple" size="sm">{copy.selfHostedBadge}</Badge>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-fg-muted">
                      {isSignedIn && provider.auth_status.kind === 'signed_in'
                        ? provider.auth_status.account_label
                        : isGuest && provider.auth_status.kind === 'guest'
                          ? `${copy.guestModeTitle} (${provider.auth_status.label})`
                          : provider.description}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  {provider.id === 'youtube' && !isSignedIn && (
                    <Button
                      variant="tinted"
                      tone="cyan"
                      size="sm"
                      onClick={() => toggleForm('youtube')}
                    >
                      {isFormOpen ? copy.cancelBtn : copy.signInBtn}
                    </Button>
                  )}

                  {isSelfHostedId(provider.id) && (
                    <Button
                      variant="tinted"
                      tone="cyan"
                      size="sm"
                      onClick={() => toggleForm(provider.id as SelfHostedId)}
                    >
                      {isFormOpen ? copy.cancelBtn : copy.configureBtn}
                    </Button>
                  )}

                  {isSignedIn && (
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => void onSignOutProvider(provider.id)}
                    >
                      {copy.signOutBtn}
                    </Button>
                  )}

                  <ToggleSwitch
                    id={`${id}-enable-${provider.id}`}
                    label={fmt(copy.enableProviderLabel, provider.display_name)}
                    checked={provider.is_enabled}
                    disabled={isSubmitting}
                    onChange={(next) => {
                      void handleToggleEnabled(provider, next);
                    }}
                  />
                </div>
              </div>

              {provider.limitation && provider.limitation.severity !== 'info' && (
                <Callout
                  tone={provider.limitation.severity === 'blocked' ? 'red' : 'amber'}
                  icon={<AlertCircle size={15} />}
                >
                  {provider.limitation.summary}
                </Callout>
              )}

              {provider.id === 'youtube' && toolsStatus && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-black/25 px-3 py-2 text-xs">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-semibold text-fg">{copy.ytdlpEngineLabel}</span>
                    <Badge tone={toolsStatus.yt_dlp.available ? 'cyan' : 'amber'} size="sm">
                      {formatYtDlpSource(toolsStatus.yt_dlp.source, copy)}
                      {toolsStatus.yt_dlp.version ? ` · ${toolsStatus.yt_dlp.version}` : ''}
                    </Badge>
                    <span className="text-fg-muted">
                      {toolsStatus.js_runtime
                        ? fmt(copy.ytdlpJsRuntimeLabel, toolsStatus.js_runtime.name)
                        : copy.ytdlpJsRuntimeMissing}
                    </span>
                  </div>
                  {(onUpdateYtdlp || (toolsStatus.yt_dlp.has_managed_copy && onResetYtdlp)) && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {toolsStatus.yt_dlp.has_managed_copy && onResetYtdlp && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isSubmitting || isUpdatingYtdlp}
                          onClick={() => void onResetYtdlp()}
                        >
                          <RotateCcw />
                          {copy.ytdlpResetBtn}
                        </Button>
                      )}
                      {onUpdateYtdlp && (
                        <Button
                          variant="tinted"
                          tone="cyan"
                          size="sm"
                          disabled={isSubmitting || isUpdatingYtdlp}
                          onClick={() => void onUpdateYtdlp()}
                        >
                          <RefreshCw className={cn(isUpdatingYtdlp && 'motion-safe:animate-spin')} />
                          {isUpdatingYtdlp ? copy.ytdlpUpdatingBtn : copy.ytdlpUpdateBtn}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {provider.id === 'youtube' && isFormOpen && (
                <YouTubeAuthForm
                  copy={copy}
                  isSubmitting={isSubmitting}
                  onSignInYouTube={onSignInYouTube}
                  onOpenYouTubeBrowserAuth={onOpenYouTubeBrowserAuth}
                  onImportYouTubeBrowserCookies={onImportYouTubeBrowserCookies}
                  onSuccess={() => setExpandedAuth(null)}
                />
              )}

              {isSelfHostedId(provider.id) && isFormOpen && (
                <SelfHostedAuthForm
                  key={provider.id}
                  provider={provider}
                  copy={copy}
                  isSubmitting={isSubmitting}
                  onSubmit={async (url, user, pass) =>
                    provider.id === 'jellyfin'
                      ? Boolean(await onConfigureJellyfin?.(url, user, pass))
                      : onConfigureNavidrome(url, user, pass)
                  }
                  onSuccess={() => setExpandedAuth(null)}
                />
              )}
            </Card>
          );
        })}
      </div>

      {(onUpdateCacheSettings || onClearStreamCache) && (
        <StreamCacheCard
          copy={copy}
          cacheStats={cacheStats}
          isSubmitting={isSubmitting}
          onUpdateCacheSettings={onUpdateCacheSettings}
          onClearStreamCache={onClearStreamCache}
        />
      )}

      {/* Guest mode card */}
      <button
        type="button"
        onClick={() => void onSwitchToGuestMode()}
        className={cn(
          'flex items-center justify-between rounded-2xl border px-4 py-3 text-left transition-colors',
          isGuestInUse
            ? 'border-accent-cyan/55 bg-accent-cyan/10'
            : 'border-line bg-card/70 hover:border-line-accent hover:bg-surface-hover',
        )}
      >
        <div className="flex items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-line bg-black/35 text-accent-cyan">
            <Users size={17} />
          </div>
          <div>
            <div className="text-sm font-bold text-fg">{copy.guestModeTitle}</div>
            <div className="text-xs text-fg-muted">
              {isGuestInUse ? copy.guestModeInUse : copy.guestModeSwitchDesc}
            </div>
          </div>
        </div>
        {isGuestInUse && (
          <Badge tone="cyan" size="sm">
            <Check size={12} />
          </Badge>
        )}
      </button>
    </div>
  );
};
