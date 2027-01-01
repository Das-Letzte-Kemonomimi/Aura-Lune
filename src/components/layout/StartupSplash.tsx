import React from 'react';
import type { Translations } from '../../i18n';
import type { BootState } from '../../hooks/useAppBootstrap';
import { cn } from '../../utils/cn';
import { Badge, EqBars, ProgressBar } from '../ui';

export interface StartupSplashProps {
  bootState: BootState;
  appVersion: string;
  loc: Translations;
}

/**
 * Full-screen startup overlay shown while initial settings, theme, audio devices,
 * queue, and music library are hydrated from the Rust backend.
 */
export const StartupSplash: React.FC<StartupSplashProps> = ({
  bootState,
  appVersion,
  loc,
}) => {
  const stageLabel = {
    themes: loc.startup.loadingThemes,
    settings: loc.startup.loadingSettings,
    devices: loc.startup.loadingDevices,
    queue: loc.startup.loadingQueue,
    library: loc.startup.loadingLibrary,
    ready: loc.startup.ready,
  }[bootState.stage];

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={!bootState.isExiting}
      aria-label={loc.startup.initializing}
      className={cn(
        'fixed inset-0 z-140 flex flex-col items-center justify-center overflow-hidden bg-deep px-6 text-center transition-opacity duration-300 ease-out motion-reduce:transition-none',
        bootState.isExiting ? 'pointer-events-none opacity-0' : 'opacity-100',
      )}
    >
      {/* Ambient theme-aware glow — pure radial-gradient, zero offscreen Gaussian passes */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-splash-glow"
      />

      <div className="relative flex flex-col items-center gap-6">
        {/* Emblem with subtle rotating halo */}
        <div className="relative flex size-26 items-center justify-center">
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-line-accent/60 shadow-halo-2xl shadow-accent-purple/30 motion-safe:animate-spin [animation-duration:4s]"
          />
          <div className="relative flex size-22 items-center justify-center rounded-full border border-line bg-surface/95 shadow-halo-2xl shadow-accent-purple/30">
            <img
              src="/icon_lineout.svg"
              alt=""
              aria-hidden="true"
              className="size-16"
            />
          </div>
        </div>

        {/* Wordmark and optional version badge */}
        <div className="flex flex-col items-center gap-2">
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-extrabold tracking-tight text-fg text-shadow-soft">
              Auralune
            </h1>
            {appVersion && (
              <Badge tone="purple" size="xs" mono>
                v{appVersion.replace(/^v/, '')}
              </Badge>
            )}
          </div>
          <p className="text-xs font-medium tracking-wide text-fg-secondary">
            {loc.startup.initializing}
          </p>
        </div>

        {/* Progress bar, mini equalizer pulse, and localized stage readout */}
        <div className="flex w-60 flex-col items-center gap-2.5">
          <ProgressBar value={bootState.progress} size="sm" label={stageLabel} />
          <div className="flex w-full items-center justify-between gap-2 text-xs text-fg-muted">
            <span className="flex items-center gap-2 truncate">
              <EqBars />
              <span className="truncate">{stageLabel}</span>
            </span>
            <span className="shrink-0 font-mono text-xxs text-fg-secondary">
              {bootState.progress}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
