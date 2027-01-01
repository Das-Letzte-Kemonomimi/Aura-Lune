import type React from 'react';
import { SegmentedControl, Select, SettingRow, type SelectProps } from '../../components/ui';

export interface SegmentedRowProps<T extends string | number> {
  title: string;
  description?: React.ReactNode;
  items: readonly { value: T; label: string }[];
  value: T | undefined;
  onChange: (value: T) => void;
  /** Puts the choices below the title instead of on its right. */
  stacked?: boolean;
  /** What stands on the right of a stacked row. */
  action?: React.ReactNode;
}

/** A setting with a few choices, all in view. */
export function SegmentedRow<T extends string | number>({
  title,
  description,
  items,
  value,
  onChange,
  stacked,
  action,
}: SegmentedRowProps<T>) {
  const choices = (
    <SegmentedControl
      size="sm"
      label={title}
      items={items.map((item) => ({ value: String(item.value), label: item.label }))}
      value={String(value)}
      onChange={(next) => {
        const chosen = items.find((item) => String(item.value) === next);
        if (chosen) onChange(chosen.value);
      }}
      className="flex-wrap"
    />
  );

  return (
    <SettingRow compact title={title} description={description} control={stacked ? action : choices}>
      {stacked && choices}
    </SettingRow>
  );
}

export interface SelectRowProps<T extends string> extends Pick<SelectProps<T>, 'value' | 'options' | 'onChange'> {
  title: string;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  /** Width of the drop-down. */
  className?: string;
  children?: React.ReactNode;
}

/** A setting with many choices, in a drop-down on the right. */
export function SelectRow<T extends string>({
  title,
  description,
  icon,
  className = 'w-auto',
  children,
  ...select
}: SelectRowProps<T>) {
  return (
    <SettingRow
      compact
      title={title}
      description={description}
      icon={icon}
      control={<Select aria-label={title} {...select} align="end" className={className} />}
    >
      {children}
    </SettingRow>
  );
}
