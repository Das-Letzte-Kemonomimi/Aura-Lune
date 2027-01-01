import React, { useId, useState } from 'react';
import { AlertCircle, Check, Globe, HardDrive, Users, Wrench } from '../../../components/ui/icons';
import { Badge, Button, Callout, Card, Skeleton } from '../../../components/ui';
import { ToggleSwitch } from '../../../components/common/ToggleSwitch';
import type { useProvidersConfig } from '../../../hooks/useProvidersConfig';
import type { ProviderStatus } from '../../../types/integrations';
import type { ExternalToolsStatus } from '../../../types/tools';
import { toolSourceLabel, youtubeNeedsTools } from '../../settings/tools/toolsModel';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { resolveSearchCopy, type SearchCopy } from '../searchCopy';
import { YouTubeAuthForm } from './YouTubeAuthForm';
import { SelfHostedAuthForm } from './SelfHostedAuthForm';
import { SearchSuggestionsCard } from './SearchSuggestionsCard';
import { StreamCacheCard } from './StreamCacheCard';
import { YouTubeQualityRow } from './YouTubeQualityRow';

type ProvidersConfig = ReturnType<typeof useProvidersConfig>;

export interface ProvidersPanelProps {
  loc: Translations;
  config: ProvidersConfig;
  onClearStreamCache: () => Promise<void>;
  /** Opens Settings → External tools (yt-dlp and Deno are managed there). */
  onManageTools: () => void;
}

const isSelfHosted = (provider: ProviderStatus) => provider.id === 'navidrome' || provider.id === 'jellyfin';

/** Body of Settings → Providers: the streaming services, suggestions, the stream cache and guest mode. */
export const ProvidersPanel: React.FC<ProvidersPanelProps> = ({ loc, config, onClearStreamCache, onManageTools }) => {
  const copy = resolveSearchCopy(loc);
  const [openFormId, setOpenFormId] = useState<string | null>(null);
  const { activeProvider, isSubmittingAuth } = config;
  const isGuestInUse = activeProvider?.is_enabled && activeProvider.id === 'youtube' && activeProvider.auth_status.kind === 'guest';

  const toggleForm = (providerId: string) => {
    config.setAuthError(null);
    setOpenFormId((open) => (open === providerId ? null : providerId));
  };
  const toggleEnabled = async (provider: ProviderStatus, next: boolean) => {
    config.setAuthError(null);
    await config.toggleProviderEnabled(provider.id, next);
    if (next && isSelfHosted(provider) && provider.auth_status.kind === 'signed_out') setOpenFormId(provider.id);
    else if (!next) setOpenFormId((open) => (open === provider.id ? null : open));
  };

  return (
    <div className="flex flex-col gap-4">
      {config.authError && (
        <Callout tone="red" icon={<AlertCircle size={16} />}>
          {config.authError}
        </Callout>
      )}

      {/* Streaming services */}
      <div className="flex flex-col gap-2.5">
        <span className="label-caps px-1 text-fg-muted">{copy.streamingServicesLabel}</span>

        {/* Same heights as the three service cards, so nothing below moves when they arrive. */}
        {config.isLoadingProviders && !config.hasLoadedProviders && (
          <>
            <Skeleton className="h-52 rounded-2xl" />
            <Skeleton className="h-19 rounded-2xl" />
            <Skeleton className="h-19 rounded-2xl" />
          </>
        )}

        {config.providers.map((provider) => {
          const isFormOpen = openFormId === provider.id;
          const closeForm = () => setOpenFormId(null);
          return (
            <Card
              key={provider.id}
              padding="md"
              className={cn(
                'flex flex-col gap-3 rounded-2xl transition-opacity',
                provider.is_enabled ? 'border-accent-purple/45' : 'opacity-75',
              )}
            >
              <ProviderHeader
                copy={copy}
                provider={provider}
                isFormOpen={isFormOpen}
                isSubmitting={isSubmittingAuth}
                onToggleForm={() => toggleForm(provider.id)}
                onSignOut={() => void config.signOutProvider(provider.id)}
                onToggleEnabled={(next) => void toggleEnabled(provider, next)}
              />

              {provider.limitation && provider.limitation.severity !== 'info' && (
                <Callout tone={provider.limitation.severity === 'blocked' ? 'red' : 'amber'} icon={<AlertCircle size={15} />}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 flex-1">{provider.limitation.summary}</span>
                    {provider.id === 'youtube' && youtubeNeedsTools(config.toolsStatus) && (
                      <Button variant="secondary" size="sm" onClick={onManageTools}>
                        <Wrench />
                        {loc.tools.setUp}
                      </Button>
                    )}
                  </div>
                </Callout>
              )}

              {provider.id === 'youtube' && (
                <>
                  {config.toolsStatus ? (
                    <YtDlpRow loc={loc} tools={config.toolsStatus} onManageTools={onManageTools} />
                  ) : (
                    <Skeleton className="h-11" />
                  )}
                  <YouTubeQualityRow
                    copy={copy}
                    value={config.youtubeQuality}
                    disabled={isSubmittingAuth}
                    onChange={config.updateYouTubeQuality}
                  />
                  {isFormOpen && (
                    <YouTubeAuthForm
                      loc={loc}
                      config={config}
                      needsYtDlp={config.toolsStatus !== null && !config.toolsStatus.yt_dlp.available}
                      onManageTools={onManageTools}
                      onSuccess={closeForm}
                    />
                  )}
                </>
              )}

              {isSelfHosted(provider) && isFormOpen && (
                <SelfHostedAuthForm
                  provider={provider}
                  copy={copy}
                  isSubmitting={isSubmittingAuth}
                  onSubmit={provider.id === 'jellyfin' ? config.configureJellyfin : config.configureNavidrome}
                  onSuccess={closeForm}
                />
              )}
            </Card>
          );
        })}
      </div>

      <SearchSuggestionsCard copy={copy} />

      <StreamCacheCard
        copy={copy}
        cacheStats={config.cacheStats}
        isSubmitting={isSubmittingAuth}
        onUpdateCacheSettings={config.updateCacheSettings}
        onClearStreamCache={onClearStreamCache}
      />

      {/* Guest mode card */}
      <button
        type="button"
        onClick={() => void config.switchToGuestMode()}
        className={cn(
          'flex items-center justify-between rounded-2xl border px-4 py-3 text-left transition-colors',
          isGuestInUse
            ? 'border-accent-purple/55 bg-accent-purple/15'
            : 'border-line bg-card/70 hover:border-line-accent hover:bg-surface-hover',
        )}
      >
        <div className="flex items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-tint text-fg-secondary">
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
          <Badge tone="purple" size="sm">
            <Check size={12} />
          </Badge>
        )}
      </button>
    </div>
  );
};

/** Account line of a service: who is signed in, the guest session, or else what the service is. */
function accountLine({ auth_status: auth, description }: ProviderStatus, copy: SearchCopy): string {
  if (auth.kind === 'signed_in') return auth.account_label;
  return auth.kind === 'guest' ? `${copy.guestModeTitle} (${auth.label})` : description;
}

interface ProviderHeaderProps {
  copy: SearchCopy;
  provider: ProviderStatus;
  isFormOpen: boolean;
  isSubmitting: boolean;
  onToggleForm: () => void;
  onSignOut: () => void;
  onToggleEnabled: (next: boolean) => void;
}

/** Name and account of a service with its sign-in buttons and on/off switch. */
function ProviderHeader({ copy, provider, isFormOpen, isSubmitting, onToggleForm, onSignOut, onToggleEnabled }: ProviderHeaderProps) {
  const id = useId();
  const isSignedIn = provider.auth_status.kind === 'signed_in';
  const selfHosted = isSelfHosted(provider);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-tint text-fg">
          {selfHosted ? <HardDrive size={18} /> : <Globe size={18} />}
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-fg">{provider.display_name}</span>
            {provider.is_default && <Badge size="sm">{copy.defaultFreeBadge}</Badge>}
            {selfHosted && <Badge size="sm">{copy.selfHostedBadge}</Badge>}
          </div>
          <p className="mt-0.5 text-xs text-fg-muted">{accountLine(provider, copy)}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {(selfHosted || !isSignedIn) && (
          <Button variant="secondary" size="sm" onClick={onToggleForm}>
            {isFormOpen ? copy.cancelBtn : selfHosted ? copy.configureBtn : copy.signInBtn}
          </Button>
        )}
        {isSignedIn && (
          <Button variant="danger" size="sm" disabled={isSubmitting} onClick={onSignOut}>
            {copy.signOutBtn}
          </Button>
        )}
        <ToggleSwitch
          id={id}
          label={fmt(copy.enableProviderLabel, provider.display_name)}
          checked={provider.is_enabled}
          disabled={isSubmitting}
          onChange={onToggleEnabled}
        />
      </div>
    </div>
  );
}

/** The yt-dlp and JavaScript runtime that YouTube Music plays through. */
function YtDlpRow({ loc, tools, onManageTools }: { loc: Translations; tools: ExternalToolsStatus; onManageTools: () => void }) {
  const copy = resolveSearchCopy(loc);
  const { yt_dlp: ytDlp, js_runtime: jsRuntime } = tools;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/25 px-3 py-2 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-semibold text-fg">{copy.ytdlpEngineLabel}</span>
        <Badge tone={ytDlp.available ? 'cyan' : 'amber'} size="sm">
          {toolSourceLabel(ytDlp.source, loc)}
          {ytDlp.version ? ` · ${ytDlp.version}` : ''}
        </Badge>
        <span className="text-fg-muted">
          {jsRuntime ? fmt(copy.ytdlpJsRuntimeLabel, jsRuntime.name) : copy.ytdlpJsRuntimeMissing}
        </span>
      </div>
      <Button variant="ghost" size="sm" onClick={onManageTools}>
        <Wrench />
        {loc.tools.manage}
      </Button>
    </div>
  );
}
