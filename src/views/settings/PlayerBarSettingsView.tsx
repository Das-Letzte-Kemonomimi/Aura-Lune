import React from 'react';
import { PanelBottom } from '../../components/ui/icons';
import { OptionCard, SettingsGroup } from '../../components/ui';
import { SettingsPage } from './SettingsPage';
import { PLAYER_BAR_LAYOUTS, usePlayerBarLayout, type PlayerBarLayout } from '../../hooks/usePlayerBarLayout';
import type { Translations } from '../../i18n';

/** Miniature blocks of the bar: cover, text lines, transport dots, seek and volume lines. */
const Cover = () => <span className="size-5 shrink-0 rounded-sm bg-white/50" />;
const Text = () => (
  <span className="flex w-6 shrink-0 flex-col gap-1">
    <span className="h-1 w-full rounded-full bg-white/60" />
    <span className="h-0.5 w-2/3 rounded-full bg-white/30" />
  </span>
);
const Dots = () => (
  <span className="flex shrink-0 justify-center gap-1">
    <span className="size-1 rounded-sm bg-white/40" />
    <span className="size-1 rounded-sm bg-white/40" />
    <span className="size-1 rounded-sm bg-white/40" />
  </span>
);
const Line = () => <span className="h-0.5 w-full rounded-full bg-white/40" />;
const Tools = () => <span className="ml-auto h-0.5 w-5 shrink-0 rounded-full bg-white/30" />;

const PREVIEWS: Record<PlayerBarLayout, React.ReactNode> = {
  classic: (
    <span className="flex h-9 items-center gap-1.5 border-t border-line bg-white/5 px-1.5">
      <Cover />
      <Text />
      <span className="mx-auto flex w-1/3 flex-col gap-1.5">
        <Dots />
        <Line />
      </span>
      <Tools />
    </span>
  ),
  centered: (
    <span className="flex h-9 items-center gap-1.5 border-t border-line bg-white/5 px-1.5">
      <Cover />
      <Dots />
      <span className="mx-auto flex w-1/3 flex-col items-center gap-1">
        <span className="h-1 w-2/3 rounded-full bg-white/60" />
        <span className="h-0.5 w-1/2 rounded-full bg-white/30" />
        <Line />
      </span>
      <Tools />
    </span>
  ),
  compact: (
    <span className="flex h-6 items-center gap-1.5 border-t border-line bg-white/5 px-1.5">
      <span className="size-3.5 shrink-0 rounded-sm bg-white/50" />
      <Text />
      <Dots />
      <span className="flex-1">
        <span className="block h-0.5 w-full rounded-full bg-white/40" />
      </span>
      <Tools />
    </span>
  ),
};

export const PlayerBarSettingsView: React.FC<{ loc: Translations }> = ({ loc }) => {
  const [layout, setLayout] = usePlayerBarLayout();
  const labels: Record<PlayerBarLayout, string> = {
    classic: loc.settings.playerBarClassic,
    centered: loc.settings.playerBarCentered,
    compact: loc.settings.playerBarCompact,
  };

  return (
    <SettingsPage title={loc.settings.nav.playerBar} icon={<PanelBottom size={22} />} tone="cyan">
      <SettingsGroup label={loc.settings.playerBarLayoutTitle} description={loc.settings.playerBarLayoutDesc}>
        <div className="grid grid-cols-3 gap-2 p-3">
          {PLAYER_BAR_LAYOUTS.map((value) => (
            <OptionCard
              key={value}
              pressed={layout === value}
              tone="cyan"
              onClick={() => setLayout(value)}
              className="min-w-0 items-stretch gap-2 p-2 aria-pressed:text-fg"
            >
              {/* A miniature window with the bar at its bottom edge */}
              <span aria-hidden="true" className="flex h-20 flex-col justify-end overflow-hidden rounded-lg border border-line bg-black/30">
                <span className="grid flex-1 grid-cols-4 gap-1.5 p-1.5">
                  {[0, 1, 2, 3].map((i) => (
                    <span key={i} className="rounded-sm bg-white/10" />
                  ))}
                </span>
                {PREVIEWS[value]}
              </span>
              <span className="text-center text-sm font-bold">{labels[value]}</span>
            </OptionCard>
          ))}
        </div>
      </SettingsGroup>
    </SettingsPage>
  );
};
