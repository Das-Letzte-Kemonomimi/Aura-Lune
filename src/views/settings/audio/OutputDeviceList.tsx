import React, { useId } from 'react';
import { Speaker } from '../../../components/ui/icons';
import { Badge, SettingsGroup, Skeleton } from '../../../components/ui';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { findSink, isChoiceMissing } from './outputModel';
import type { PlayingThroughCardProps } from './PlayingThroughCard';
import { SINK_ICONS } from './sinkIcons';

export interface OutputDeviceListProps extends PlayingThroughCardProps {
  /** `null` follows the system default. */
  onSelectOutput: (device: string | null) => void;
}

interface DeviceRowProps {
  group: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  badge?: React.ReactNode;
  onSelect: () => void;
}

const DeviceRow: React.FC<DeviceRowProps> = ({
  group,
  title,
  description,
  icon,
  checked,
  disabled,
  badge,
  onSelect,
}) => (
  <label
    className={cn(
      'flex cursor-pointer items-center gap-3 px-4 py-3 first:rounded-t-xl last:rounded-b-xl hover:bg-white/5 has-checked:bg-accent-green/10',
      disabled && 'cursor-not-allowed opacity-50',
    )}
  >
    <input
      type="radio"
      name={group}
      className="size-4 shrink-0 cursor-pointer accent-accent-green disabled:cursor-not-allowed"
      checked={checked}
      disabled={disabled}
      onChange={onSelect}
    />
    <span aria-hidden="true" className="flex shrink-0 text-fg-muted [&_svg]:size-5">
      {icon}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-ui font-semibold text-fg">{title}</span>
      <span className="block truncate text-xs text-fg-muted">{description}</span>
    </span>
    {badge}
  </label>
);

/** Radio list of output devices. Picking one moves only this app, not the system default. */
export const OutputDeviceList: React.FC<OutputDeviceListProps> = ({ loc, outputs, onSelectOutput }) => {
  const text = loc.settings.output;
  const group = useId();
  if (!outputs) return <Skeleton className="h-52 rounded-xl" />;

  const disabled = !outputs.can_select;
  const defaultSink = findSink(outputs, outputs.system_default);
  const inUse = <Badge tone="green">{text.inUse}</Badge>;

  return (
    <SettingsGroup label={text.devices} description={disabled ? text.cannotSelect : text.devicesHint}>
      <div role="radiogroup" aria-label={text.devices} className="divide-y divide-line">
        <DeviceRow
          group={group}
          title={text.systemDefault}
          description={defaultSink ? fmt(text.followsDesktop, defaultSink.label) : text.followsDesktopUnknown}
          icon={<Speaker />}
          checked={outputs.selected === null}
          disabled={disabled}
          onSelect={() => onSelectOutput(null)}
        />
        {outputs.outputs.map((sink) => {
          const Icon = SINK_ICONS[sink.kind];
          return (
            <DeviceRow
              key={sink.name}
              group={group}
              title={sink.label}
              description={[text.kind[sink.kind], sink.detail].filter(Boolean).join(' · ')}
              icon={<Icon />}
              checked={outputs.selected === sink.name}
              disabled={disabled}
              badge={outputs.active === sink.name ? inUse : undefined}
              onSelect={() => onSelectOutput(sink.name)}
            />
          );
        })}
        {/* A saved device that is unplugged stays listed, so the choice is visible. */}
        {isChoiceMissing(outputs) && (
          <DeviceRow
            group={group}
            title={outputs.selected ?? ''}
            description={text.notConnected}
            icon={<Speaker />}
            checked
            disabled
            onSelect={() => {}}
          />
        )}
      </div>
    </SettingsGroup>
  );
};
