import type React from 'react';
import { cn } from '../../utils/cn';
import { Checkbox } from '../ui';
import { GripVertical } from '../ui/icons';

interface RowGutterProps {
  role?: 'cell';
  /** Name of the selection checkbox, e.g. "Select Blue Bird". */
  label: string;
  selected: boolean;
  onToggle: (range: boolean) => void;
  gripLabel: string;
  /** Starts a reorder; without it there is no grip. */
  onGripDown?: (e: React.PointerEvent) => void;
}

/** Leading gutter of a track table row: its selection checkbox and drag grip. */
export function RowGutter({ role, label, selected, onToggle, gripLabel, onGripDown }: RowGutterProps) {
  return (
    <div role={role} className="flex items-center gap-1 self-stretch pl-1.5" onClick={(e) => e.stopPropagation()}>
      <Checkbox
        aria-label={label}
        tabIndex={-1}
        checked={selected}
        onChange={(e) => onToggle(e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey)}
        className={cn(!selected && 'opacity-55 group-focus-within:opacity-100 group-hover:opacity-100')}
      />
      {onGripDown && (
        <span
          role="presentation"
          title={gripLabel}
          onPointerDown={onGripDown}
          className="cursor-grab touch-none text-fg-muted group-hover:text-fg active:cursor-grabbing"
        >
          <GripVertical size={14} />
        </span>
      )}
    </div>
  );
}
