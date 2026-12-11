import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, BrandDeno, RefreshCw, Terminal, Wrench } from '../../components/ui/icons';
import { Button, Callout, SettingRow, SettingsGroup, Skeleton } from '../../components/ui';
import type { Language, Translations } from '../../i18n';
import type { ToolId } from '../../types/tools';
import { TOOL_LABELS, installPercent, useExternalTools } from '../../hooks/useExternalTools';
import { AiModelList } from '../../components/common/AiModelList';
import { modelFocusStore } from '../../state/settingsData';
import { useSnapshot } from '../../state/snapshotStore';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { SettingsPage } from './SettingsPage';
import { ToggleRow } from './ToggleRow';
import { ToolCard } from './tools/ToolCard';
import { jsRuntimeLabel } from './tools/toolsModel';

export interface ToolsSettingsViewProps {
  language: Language;
  loc: Translations;
}

/**
 * Settings → External tools: installs and updates the yt-dlp and Deno copies that YouTube Music,
 * URL import and browser sign-in rely on, and shows which ones are in use. The optional AI
 * models are downloaded and removed here too.
 */
export const ToolsSettingsView: React.FC<ToolsSettingsViewProps> = ({ language, loc }) => {
  const t = loc.tools;
  const { status, busyTool, progress, isChecking, error, install, remove, checkUpdates, setAutoUpdate } =
    useExternalTools();

  // A feature that needs a model sends the user here: remember which one, then clear the request.
  const requestedModel = useSnapshot(modelFocusStore);
  const [focusedModel, setFocusedModel] = useState<string | null>(null);
  useEffect(() => {
    if (!requestedModel) return;
    setFocusedModel(requestedModel);
    modelFocusStore.set(null);
  }, [requestedModel]);

  const lastChecked = status?.last_update_check_ms
    ? new Date(status.last_update_check_ms).toLocaleString(language)
    : t.never;

  const cards: { id: ToolId; icon: React.ReactNode; description: string; usedBy: string }[] = [
    { id: 'yt_dlp', icon: <Terminal size={18} />, description: t.ytdlpDesc, usedBy: t.usedByYtdlp },
    { id: 'deno', icon: <BrandDeno size={18} />, description: t.denoDesc, usedBy: t.usedByDeno },
  ];

  return (
    <SettingsPage
      title={t.title}
      description={t.description}
      icon={<Wrench />}
      tone="cyan"
      actions={
        <Button onClick={() => void checkUpdates()} disabled={!status || isChecking || busyTool !== null}>
          <RefreshCw className={cn(isChecking && 'motion-safe:animate-spin')} />
          {isChecking ? t.checking : t.checkNow}
        </Button>
      }
    >
      {error && (
        <Callout role="alert" tone="danger" icon={<AlertTriangle size={18} />} className="whitespace-pre-line">
          {error}
        </Callout>
      )}

      {/* Same heights as the two tool cards and the two groups below them. */}
      {!status && !error && (
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-30 rounded-2xl" />
          <Skeleton className="h-30 rounded-2xl" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      )}

      {status && (
        <div className="flex flex-col gap-2.5">
          {cards.map(({ id, icon, description, usedBy }) => (
            <ToolCard
              key={id}
              loc={loc}
              tool={id === 'yt_dlp' ? status.yt_dlp : status.deno}
              name={TOOL_LABELS[id]}
              icon={icon}
              description={description}
              usedBy={usedBy}
              busy={busyTool === id}
              locked={busyTool !== null && busyTool !== id}
              percent={installPercent(progress, id)}
              onInstall={() => void install(id)}
              onRemove={() => void remove(id)}
            />
          ))}
        </div>
      )}

      {status && (
        <SettingsGroup label={t.jsRuntimeTitle}>
          {status.js_runtime ? (
            <SettingRow
              compact
              title={fmt(t.jsRuntimeInUse, jsRuntimeLabel(status.js_runtime.name))}
              description={<span className="font-mono break-all">{status.js_runtime.path}</span>}
            />
          ) : (
            <Callout tone="amber" icon={<AlertCircle size={15} />} className="m-3">
              {t.jsRuntimeNone}
            </Callout>
          )}
        </SettingsGroup>
      )}

      {status && (
        <SettingsGroup label={loc.updates.title}>
          <ToggleRow
            title={t.autoUpdate}
            description={`${t.autoUpdateDesc} ${fmt(t.lastChecked, lastChecked)}`}
            checked={status.auto_update}
            onChange={(enabled) => void setAutoUpdate(enabled)}
          />
        </SettingsGroup>
      )}

      <AiModelList loc={loc} title={loc.analysis.tabModels} focusedId={focusedModel} />
    </SettingsPage>
  );
};
