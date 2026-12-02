import React from 'react';
import { ArrowDown, ArrowUp, ListPlus, Trash2, X } from '../../../../components/ui/icons';
import type { Translations } from '../../../../i18n';
import { Badge, Button, IconButton } from '../../../../components/ui';
import { fmt } from '../../../../utils/fmt';

export interface QueueBulkActionBarProps {
  loc: Translations;
  selectedCount: number;
  onPlayNextSelected: () => void;
  onMoveSelectedTop: () => void;
  onMoveSelectedBottom: () => void;
  onRemoveSelected: () => void;
  onClearSelection: () => void;
}

export const QueueBulkActionBar: React.FC<QueueBulkActionBarProps> = React.memo(({
  loc,
  selectedCount,
  onPlayNextSelected,
  onMoveSelectedTop,
  onMoveSelectedBottom,
  onRemoveSelected,
  onClearSelection,
}) => {
  if (selectedCount <= 0) return null;

  return (
    <div
      role="region"
      aria-label={fmt(loc.queue.selectedCount, String(selectedCount))}
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent-purple/35 bg-accent-purple/15 px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <Badge tone="purple">{fmt(loc.queue.selectedCount, String(selectedCount))}</Badge>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="tinted" tone="cyan" size="sm" onClick={onPlayNextSelected}>
          <ListPlus size={13} />
          {loc.queue.playNext}
        </Button>
        <Button variant="secondary" size="sm" onClick={onMoveSelectedTop}>
          <ArrowUp size={13} />
          {loc.queue.moveToTop}
        </Button>
        <Button variant="secondary" size="sm" onClick={onMoveSelectedBottom}>
          <ArrowDown size={13} />
          {loc.queue.moveToBottom}
        </Button>
        <Button variant="danger" size="sm" onClick={onRemoveSelected}>
          <Trash2 size={13} />
          {loc.queue.remove}
        </Button>
        <IconButton size="sm" label={loc.queue.clearSelection} onClick={onClearSelection}>
          <X size={14} />
        </IconButton>
      </div>
    </div>
  );
});
