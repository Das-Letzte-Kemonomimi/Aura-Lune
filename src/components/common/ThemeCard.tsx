import type { Translations } from '../../i18n';
import type { Theme } from '../../types/theme';
import { cn } from '../../utils/cn';
import { OptionCard } from '../ui';

interface ThemeCardProps {
  theme: Theme;
  active: boolean;
  onSelect: (id: string) => void;
  loc: Translations;
}

/** A theme to pick: its name, origin and main colours. */
export function ThemeCard({ theme, active, onSelect, loc }: ThemeCardProps) {
  const { tokens } = theme;
  const swatches = [
    { label: loc.settings.tokenBg, color: tokens.bg_deep, bordered: true },
    { label: loc.settings.tokenCard, color: tokens.bg_card, bordered: true },
    { label: loc.settings.tokenPink, color: tokens.accent_pink, bordered: false },
    { label: loc.settings.tokenPurple, color: tokens.accent_purple, bordered: false },
    { label: loc.settings.tokenCyan, color: tokens.accent_cyan, bordered: false },
  ];

  return (
    <OptionCard pressed={active} onClick={() => onSelect(theme.id)} className="w-full gap-2 overflow-hidden px-3 py-2.5">
      <span className="w-full truncate text-sm font-bold text-fg">{theme.name}</span>
      {theme.attribution && <span className="w-full text-xs leading-snug text-fg-muted">{theme.attribution}</span>}
      {/* Token colour swatches (runtime theme colours) */}
      <span className="mt-auto flex items-center gap-1.5 pt-1">
        {swatches.map((swatch) => (
          <span
            key={swatch.label}
            title={`${swatch.label}: ${swatch.color}`}
            className={cn('size-5 rounded-md', swatch.bordered && 'border border-line')}
            style={{ background: swatch.color }}
          />
        ))}
      </span>
    </OptionCard>
  );
}
