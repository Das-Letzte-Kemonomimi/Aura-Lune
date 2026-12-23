import { ThemeCard } from '../../../components/common/ThemeCard';
import { SegmentedControl } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import type { Theme } from '../../../types/theme';

export interface LookStepProps {
  loc: Translations;
  themes: Theme[];
  currentThemeId: string | undefined;
  onSelectTheme: (id: string) => void;
  deck: NowPlayingVisualMode;
  onSelectDeck: (deck: NowPlayingVisualMode) => void;
}

/** Step 3: the theme and the deck. Both apply at once, to the wallpaper and the unit beside the step. */
export function LookStep({ loc, themes, currentThemeId, onSelectTheme, deck, onSelectDeck }: LookStepProps) {
  return (
    <>
      <div
        role="group"
        aria-label={loc.onboarding.theme}
        className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(44),1fr))] gap-2"
      >
        {themes.map((theme) => (
          <ThemeCard key={theme.id} theme={theme} active={theme.id === currentThemeId} onSelect={onSelectTheme} loc={loc} />
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <h2 className="text-ui font-semibold text-fg">{loc.player.displayModeLabel}</h2>
        <SegmentedControl
          label={loc.player.displayModeLabel}
          fullWidth
          value={deck}
          onChange={onSelectDeck}
          items={[
            { value: 'cover', label: loc.player.displayCover },
            { value: 'turntable', label: loc.player.displayVinyl },
            { value: 'tape', label: loc.player.displayTape },
            { value: 'vumeter', label: 'VU' },
          ]}
        />
      </div>
    </>
  );
}
