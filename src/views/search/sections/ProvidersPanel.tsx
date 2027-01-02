import React, { useId, useState } from 'react';
import { AlertCircle, Globe, HardDrive, Users, Wrench } from '../../../components/ui/icons';
import { Badge, Button, Callout, IconTile, OptionCard, SettingsGroup, Skeleton } from '../../../components/ui';
import { ToggleSwitch } from '../../../components/common/ToggleSwitch';
import type { useProvidersConfig } from '../../../hooks/useProvidersConfig';
import type { ProviderStatus } from '../../../types/integrations';
import type { ExternalToolsStatus } from '../../../types/tools';
import { toolSourceLabel, youtubeNeedsTools } from '../../settings/tools/toolsModel';
import type { Translations } from '../../../i18n';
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
  const isGuestInUse =
    activeProvider !== null && activeProvider.is_enabled && activeProvider.id === 'youtube' && activeProvider.auth_status.kind === 'guest';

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
        <Callout tone="danger" icon={<AlertCircle />}>
          {config.authError}
        </Callout>
      )}

      <SettingsGroup label={copy.streamingServicesLabel}>
        {/* Same heights as the three services, so nothing below moves when they arrive. */}
        {config.isLoadingProviders && !config.hasLoadedProviders && (
          <div className="flex flex-col gap-3 p-4">
            <Skeleton className="h-44" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        )}

        {config.providers.map((provider) => {
          const isFormOpen = openFormId === provider.id;
          const closeForm = () => setOpenFormId(null);
          return (
            <div key={provider.id} className="flex flex-col gap-3 p-4">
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
                <Callout tone={provider.limitation.severity === 'blocked' ? 'red' : 'amber'} icon={<AlertCircle />}>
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
            </div>
          );
        })}
      </SettingsGroup>

      <SearchSuggestionsCard copy={copy} />

      <StreamCacheCard
        copy={copy}
        cacheStats={config.cacheStats}
        isSubmitting={isSubmittingAuth}
        onUpdateCacheSettings={config.updateCacheSettings}
        onClearStreamCache={onClearStreamCache}
      />

      <OptionCard orientation="row" pressed={isGuestInUse} className="justify-start" onClick={() => void config.switchToGuestMode()}>
        <Users size={20} className="shrink-0 text-fg-muted" />
        <span>
          <span className="block text-sm font-semibold">{copy.guestModeTitle}</span>
          <span className="block text-xs text-fg-muted">{isGuestInUse ? copy.guestModeInUse : copy.guestModeSwitchDesc}</span>
        </span>
      </OptionCard>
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
        <IconTile size="sm" tone="neutral">
          {selfHosted ? <HardDrive size={20} /> : <Globe size={20} />}
        </IconTile>
        <div className="min-w-0">
          <h4 className="text-sm font-bold text-fg">{provider.display_name}</h4>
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
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-semibold text-fg">{copy.ytdlpEngineLabel}</span>
        {ytDlp.available ? (
          <span className="text-fg-muted">{[toolSourceLabel(ytDlp.source, loc), ytDlp.version].filter(Boolean).join(' · ')}</span>
        ) : (
          <Badge tone="amber">{toolSourceLabel(ytDlp.source, loc)}</Badge>
        )}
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
