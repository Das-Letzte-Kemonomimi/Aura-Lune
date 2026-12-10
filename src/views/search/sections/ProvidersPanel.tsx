import React, { useId, useState } from 'react';
import {
  AlertCircle,
  Check,
  Globe,
  HardDrive,
  Users,
  Wrench,
} from '../../../components/ui/icons';
import {
  Badge,
  Button,
  Callout,
  Card,
  Skeleton,
} from '../../../components/ui';
import { ToggleSwitch } from '../../../components';
import type {
  ProviderCacheStats,
  ProviderStatus,
  YouTubeStreamQuality,
} from '../../../types/integrations';
import type { ExternalToolsStatus } from '../../../types/tools';
import { toolSourceLabel, youtubeNeedsTools } from '../../settings/tools/toolsModel';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { resolveSearchCopy } from '../searchCopy';
import { YouTubeAuthForm } from './YouTubeAuthForm';
import { SelfHostedAuthForm } from './SelfHostedAuthForm';
import { StreamCacheCard } from './StreamCacheCard';
import { YouTubeQualityRow } from './YouTubeQualityRow';

export interface ProvidersPanelProps {
  loc: Translations;
  providers: ProviderStatus[];
  /** The provider list has not arrived yet: placeholders hold its place. */
  isLoading?: boolean;
  activeProvider: ProviderStatus | null;
  cacheStats?: ProviderCacheStats | null;
  toolsStatus?: ExternalToolsStatus | null;
  isSubmitting: boolean;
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
  youtubeQuality?: YouTubeStreamQuality;
  onChangeYouTubeQuality?: (quality: YouTubeStreamQuality) => Promise<unknown>;
  onClearStreamCache?: () => Promise<void>;
  /** Opens Settings → External tools (yt-dlp and Deno are managed there). */
  onManageTools?: () => void;
}

type SelfHostedId = 'navidrome' | 'jellyfin';

function isSelfHostedId(id: string): id is SelfHostedId {
  return id === 'navidrome' || id === 'jellyfin';
}

/** Shared body used by both the `Settings → Providers` tab and the quick-setup modal. */
export const ProvidersPanel: React.FC<ProvidersPanelProps> = ({
  loc,
  providers,
  isLoading = false,
  activeProvider,
  cacheStats,
  youtubeQuality = 'best',
  onChangeYouTubeQuality,
  toolsStatus,
  isSubmitting,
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
  onManageTools,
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

        {/* Same heights as the three service cards, so nothing below moves when they arrive. */}
        {isLoading && (
          <>
            <Skeleton className="h-52 rounded-2xl" />
            <Skeleton className="h-19 rounded-2xl" />
            <Skeleton className="h-19 rounded-2xl" />
          </>
        )}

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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 flex-1">{provider.limitation.summary}</span>
                    {provider.id === 'youtube' && onManageTools && youtubeNeedsTools(toolsStatus) && (
                      <Button variant="tinted" tone="cyan" size="sm" onClick={onManageTools}>
                        <Wrench />
                        {loc.tools.setUp}
                      </Button>
                    )}
                  </div>
                </Callout>
              )}

              {provider.id === 'youtube' && toolsStatus === null && <Skeleton className="h-11" />}

              {provider.id === 'youtube' && toolsStatus && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-black/25 px-3 py-2 text-xs">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-semibold text-fg">{copy.ytdlpEngineLabel}</span>
                    <Badge tone={toolsStatus.yt_dlp.available ? 'cyan' : 'amber'} size="sm">
                      {toolSourceLabel(toolsStatus.yt_dlp.source, loc)}
                      {toolsStatus.yt_dlp.version ? ` · ${toolsStatus.yt_dlp.version}` : ''}
                    </Badge>
                    <span className="text-fg-muted">
                      {toolsStatus.js_runtime
                        ? fmt(copy.ytdlpJsRuntimeLabel, toolsStatus.js_runtime.name)
                        : copy.ytdlpJsRuntimeMissing}
                    </span>
                  </div>
                  {onManageTools && (
                    <Button variant="ghost" size="sm" onClick={onManageTools}>
                      <Wrench />
                      {loc.tools.manage}
                    </Button>
                  )}
                </div>
              )}

              {provider.id === 'youtube' && onChangeYouTubeQuality && (
                <YouTubeQualityRow
                  copy={copy}
                  value={youtubeQuality}
                  disabled={isSubmitting}
                  onChange={onChangeYouTubeQuality}
                />
              )}

              {provider.id === 'youtube' && isFormOpen && (
                <YouTubeAuthForm
                  copy={copy}
                  isSubmitting={isSubmitting}
                  onSignInYouTube={onSignInYouTube}
                  onOpenYouTubeBrowserAuth={onOpenYouTubeBrowserAuth}
                  onImportYouTubeBrowserCookies={onImportYouTubeBrowserCookies}
                  onSuccess={() => setExpandedAuth(null)}
                  toolsNotice={
                    onManageTools && toolsStatus && !toolsStatus.yt_dlp.available
                      ? { text: loc.tools.cookieImportNeedsYtdlp, actionLabel: loc.tools.setUp, onAction: onManageTools }
                      : undefined
                  }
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
