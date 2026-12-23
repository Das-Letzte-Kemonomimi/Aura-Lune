import type React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../utils/cn';
import { iconSize } from './iconSize';
import { IconTile } from './IconTile';
import { highlightTones, type Tone, type ToneOrNeutral } from './tones';

const cardVariants = cva('border', {
  variants: {
    variant: {
      /** Top-level surface of a view section: the only one with an outline. */
      panel: 'rounded-2xl border-line bg-surface shadow-panel',
      /** Card inside a panel. Its fill sets it apart; the clear border keeps room for `highlight`. */
      card: 'rounded-xl border-transparent bg-card',
      /** Recessed well (readouts, code, previews). */
      inset: 'rounded-xl border-transparent bg-black/30',
    },
    padding: {
      none: '',
      /** Small tiles and list items inside a panel. */
      xs: 'px-3.5 py-2.5',
      /** Toolbars and rows: wider than tall. */
      row: 'px-4 py-3',
      sm: 'p-4',
      md: 'p-5',
      lg: 'p-6',
    },
    /** Hover highlight for a card that is itself clickable. */
    interactive: {
      true: 'hover:border-line-accent hover:bg-surface-hover',
      false: '',
    },
  },
  defaultVariants: { variant: 'card', padding: 'md', interactive: false },
});

export interface CardProps extends React.ComponentProps<'div'>, VariantProps<typeof cardVariants> {
  /** Tint the card while the feature it controls is on (`false` or unset: no tint). */
  highlight?: Tone | false;
}

/** Surface container. Use it instead of hand-written card classes. */
export function Card({ variant, padding, interactive, highlight, className, ...props }: CardProps) {
  return (
    <div
      className={cn(cardVariants({ variant, padding, interactive }), highlight && highlightTones[highlight], className)}
      {...props}
    />
  );
}

export interface SectionHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Icon shown in a tile before the title. */
  icon?: React.ReactNode;
  /** Colour of the icon tile; only for a section that reports a state (success, a warning). */
  tone?: ToneOrNeutral;
  /** Controls aligned to the right of the title (buttons, a switch). */
  actions?: React.ReactNode;
  as?: 'h2' | 'h3';
  /** Id for the heading, e.g. to label the section with `aria-labelledby`. */
  id?: string;
  className?: string;
}

/** Icon + heading + description row at the top of a card or settings section. */
export function SectionHeader({
  title,
  description,
  icon,
  tone = 'neutral',
  actions,
  as: Heading = 'h3',
  id,
  className,
}: SectionHeaderProps) {
  return (
    <div className={cn('flex justify-between gap-4', description ? 'items-start' : 'items-center', className)}>
      <div className={cn('flex min-w-0 gap-3', description ? 'items-start' : 'items-center')}>
        {icon && (
          <IconTile size="sm" tone={tone} className={iconSize.sectionHeader}>
            {icon}
          </IconTile>
        )}
        <div className="min-w-0">
          <Heading id={id} className="text-md font-bold text-fg">
            {title}
          </Heading>
          {description && <p className="mt-1 text-xs text-fg-muted">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

const pageHeaderTitle = cva('font-bold text-fg', {
  variants: { size: { md: 'text-lg', lg: 'text-xl' } },
  defaultVariants: { size: 'md' },
});

export interface PageHeaderProps extends VariantProps<typeof pageHeaderTitle> {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Icon shown in a tinted tile before the title. */
  icon?: React.ReactNode;
  tone?: ToneOrNeutral;
  /** Buttons aligned to the right of the heading; they wrap below it on narrow windows. */
  actions?: React.ReactNode;
  className?: string;
}

/** The h2 heading at the top of a view or settings tab. */
export function PageHeader({ title, description, icon, tone = 'purple', size, actions, className }: PageHeaderProps) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3', className)}>
      <div className="flex min-w-0 items-center gap-3">
        {icon && (
          <IconTile size={size === 'lg' ? 'lg' : 'md'} tone={tone} outlined className={iconSize.pageHeader}>
            {icon}
          </IconTile>
        )}
        <div className="min-w-0">
          <h2 className={pageHeaderTitle({ size })}>{title}</h2>
          {description && <p className="mt-0.5 text-ui text-fg-secondary">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export interface SettingRowProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  /** The control on the right (a `ToggleSwitch`, `Select`, `Button`…). It wraps below the text in narrow containers. */
  control?: React.ReactNode;
  /** Id of the control: the title becomes its `<label>`, so clicking the title and screen readers reach it. */
  htmlFor?: string;
  /** Extra content below the row (sliders, chips). Render it only while it is relevant. */
  children?: React.ReactNode;
  /** Flat row for a `SettingsGroup`: horizontal padding, no vertical rhythm of its own. */
  compact?: boolean;
  className?: string;
}

/** One setting: title and description on the left, its control on the right. */
export function SettingRow({
  title,
  description,
  icon,
  control,
  htmlFor,
  children,
  compact,
  className,
}: SettingRowProps) {
  return (
    <div className={cn(compact ? 'px-4 py-3' : 'py-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-48 items-start gap-3">
          {icon && <span className="mt-0.5 shrink-0 text-fg-muted">{icon}</span>}
          <div className="min-w-0">
            {htmlFor ? (
              <label htmlFor={htmlFor} className="block text-ui font-semibold text-fg">
                {title}
              </label>
            ) : (
              <div className="text-ui font-semibold text-fg">{title}</div>
            )}
            {description && <p className="mt-0.5 text-xs text-fg-muted">{description}</p>}
          </div>
        </div>
        {control && <div className="max-w-full min-w-0">{control}</div>}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}
