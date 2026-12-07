import React, { useEffect, useId, useState } from 'react';
import { Database, Trash2 } from '../../../components/ui/icons';
import { Button, Card, FieldLabel, SettingRow, TextField } from '../../../components/ui';
import { ToggleSwitch } from '../../../components';
import type { ProviderCacheStats } from '../../../types/integrations';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import type { SearchCopy } from '../searchCopy';

const CACHE_PRESET_MB: ReadonlyArray<{ mb: number; label: string }> = [
  { mb: 512, label: '512 MB' },
  { mb: 1024, label: '1 GB' },
  { mb: 2048, label: '2 GB' },
  { mb: 4096, label: '4 GB' },
  { mb: 8192, label: '8 GB' },
  { mb: 16384, label: '16 GB' },
];

function formatLimitLabel(mb: number): string {
  return formatBytes(mb * 1024 * 1024);
}

export interface StreamCacheCardProps {
  copy: SearchCopy;
  cacheStats?: ProviderCacheStats | null;
  isSubmitting: boolean;
  onUpdateCacheSettings?: (cacheEnabled: boolean, maxCacheMb: number) => Promise<unknown>;
  onClearStreamCache?: () => Promise<void>;
}

export const StreamCacheCard: React.FC<StreamCacheCardProps> = ({
  copy,
  cacheStats,
  isSubmitting,
  onUpdateCacheSettings,
  onClearStreamCache,
}) => {
  const id = useId();
  const [cacheLimitInputMb, setCacheLimitInputMb] = useState<string>(
    String(cacheStats?.max_mb ?? 2048),
  );

  useEffect(() => {
    if (cacheStats?.max_mb != null) {
      setCacheLimitInputMb(String(cacheStats.max_mb));
    }
  }, [cacheStats?.max_mb]);

  const cacheEnabled = cacheStats?.cache_enabled ?? true;
  const maxMb = cacheStats?.max_mb ?? 2048;
  const usedBytes = cacheStats?.used_bytes ?? 0;
  const cachedTracks = cacheStats?.cached_tracks ?? 0;
  const maxBytes = maxMb * 1024 * 1024;
  const usagePct = maxBytes > 0 ? Math.min(100, Math.round((usedBytes / maxBytes) * 100)) : 0;

  const applyCustomLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateCacheSettings) return;
    const parsed = Math.round(Number(cacheLimitInputMb));
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(64, Math.min(65_536, parsed));
    setCacheLimitInputMb(String(clamped));
    await onUpdateCacheSettings(cacheEnabled, clamped);
  };

  return (
    <div className="flex flex-col gap-2.5">
      <span className="label-caps px-1 text-fg-muted">{copy.cacheSectionTitle}</span>
      <Card padding="md" className="flex flex-col gap-4 rounded-2xl">
        {onUpdateCacheSettings && (
          <SettingRow
            compact
            icon={<Database size={16} />}
            title={copy.cacheEnabledTitle}
            description={copy.cacheEnabledDesc}
            htmlFor={`${id}-cache-enabled`}
            control={
              <ToggleSwitch
                id={`${id}-cache-enabled`}
                label={copy.cacheEnabledTitle}
                checked={cacheEnabled}
                disabled={isSubmitting}
                onChange={(next) => {
                  void onUpdateCacheSettings(next, maxMb);
                }}
              />
            }
          />
        )}

        <div className="flex flex-col gap-2 rounded-xl border border-line bg-black/25 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-fg">
              {fmt(
                copy.cacheUsageSummary,
                formatBytes(usedBytes),
                formatLimitLabel(maxMb),
                cachedTracks,
              )}
            </span>
            <span className="font-mono text-fg-muted">{usagePct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/40">
            <div
              className="h-full rounded-full bg-accent-cyan transition-[width] duration-300"
              style={{ width: `${usagePct}%` }}
            />
          </div>

          {onUpdateCacheSettings && cacheEnabled && (
            <div className="mt-2 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel htmlFor={`${id}-cache-limit`} className="mb-0">
                  {copy.cacheLimitLabel}
                </FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  {CACHE_PRESET_MB.map((preset) => (
                    <Button
                      key={preset.mb}
                      type="button"
                      size="sm"
                      variant={maxMb === preset.mb ? 'tinted' : 'ghost'}
                      tone={maxMb === preset.mb ? 'cyan' : undefined}
                      disabled={isSubmitting}
                      onClick={() => {
                        setCacheLimitInputMb(String(preset.mb));
                        void onUpdateCacheSettings(true, preset.mb);
                      }}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>

              <form onSubmit={(e) => void applyCustomLimit(e)} className="flex flex-wrap items-center gap-2">
                <TextField
                  id={`${id}-cache-limit`}
                  type="number"
                  min={64}
                  max={65536}
                  step={64}
                  value={cacheLimitInputMb}
                  onChange={(e) => setCacheLimitInputMb(e.target.value)}
                  className="w-32 font-mono"
                />
                <span className="text-xs font-mono text-fg-muted">MB</span>
                <Button
                  type="submit"
                  variant="tinted"
                  tone="purple"
                  size="sm"
                  disabled={isSubmitting}
                >
                  {copy.cacheApplyLimitBtn}
                </Button>
              </form>
              <p className="text-xs text-fg-muted">{copy.cacheLimitHint}</p>
            </div>
          )}

          {onClearStreamCache && (
            <div className="mt-1 flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isSubmitting}
                onClick={() => void onClearStreamCache()}
              >
                <Trash2 size={14} />
                {copy.clearCacheBtn}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
};
